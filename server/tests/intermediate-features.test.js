const fs = require('fs');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startTestServer } = require('./helpers');
const Message = require('../src/models/message.model');
const { UPLOAD_DIR } = require('../src/middleware/upload');

let t, ann, bob, cat, chatId, otherChatId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	otherChatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;
});

after(() => t.stop());

test('B1: reply to text and attachments, reject cross-chat reply, and show deleted original', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const origId = '65f200000000000000000001';
	const replyId = '65f200000000000000000002';
	const otherId = '65f200000000000000000003';

	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Original message', _id: origId }, r));
	await new Promise((r) => a.emit('newMessage', { chatId: otherChatId, message: 'Secret chat', _id: otherId }, r));

	// Cross-chat reply must be refused
	const crossAck = await new Promise((r) => a.emit('newMessage', { chatId, message: 'Cross reply', replyTo: otherId }, r));
	assert.equal(crossAck.ok, false);

	// Bob replies to Ann's message
	const annReceived = t.waitFor(a, 'newMessageReceived');
	const bobAck = await new Promise((r) => b.emit('newMessage', { chatId, message: 'Reply text', _id: replyId, replyTo: origId }, r));
	assert.equal(bobAck.ok, true);
	const got = await annReceived;
	assert.equal(got.replyTo._id, origId);
	assert.equal(got.replyTo.content, 'Original message');
	assert.equal(got.replyTo.deleted, false);

	// Replying with an image + caption (B1 + B6)
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('content', 'Photo caption reply');
	form.append('replyTo', origId);
	form.append('files', new Blob(['png-bytes'], { type: 'image/png' }), 'pic.png');
	const upRes = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form,
	});
	assert.equal(upRes.status, 201);
	const upJson = await upRes.json();
	assert.equal(upJson.message.content, 'Photo caption reply');
	assert.equal(upJson.message.attachments[0].kind, 'image');
	assert.equal(upJson.message.replyTo._id, origId);

	// Chat-list preview shows caption (B6)
	const chats = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(chats[0].lastMessage.content, 'Photo caption reply');
	assert.equal(chats[0].lastMessage.hasAttachments, true);

	// When original is deleted for everyone, replyTo reflects deleted original
	await t.api('DELETE', `/messages/${chatId}/${origId}?scope=everyone`, { token: ann.token });
	const reloaded = (await t.api('GET', `/messages/${chatId}`, { token: bob.token })).body.messages;
	const reloadedReply = reloaded.find((m) => m._id === replyId);
	assert.equal(reloadedReply.replyTo.deleted, true);
	assert.equal(reloadedReply.replyTo.content, '');

	// Clean up uploaded test file
	const fileName = path.basename(upJson.message.attachments[0].url);
	await fs.promises.unlink(path.join(UPLOAD_DIR, fileName)).catch(() => {});
});

test('B4: sender edits text within 15 min, live sync & chat preview update, others and expired blocked', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const msgId = '65f200000000000000000010';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Initial typo', _id: msgId }, r));

	const bobLive = t.waitFor(b, 'messageEdited');
	const editAck = await new Promise((r) => a.emit('editMessage', { chatId, messageId: msgId, content: 'Fixed text' }, r));
	assert.equal(editAck.ok, true);
	const editedEvent = await bobLive;
	assert.equal(editedEvent.messageId, msgId);
	assert.equal(editedEvent.content, 'Fixed text');
	assert.ok(editedEvent.editedAt);

	// Reload and chat-list preview reflect the edit
	const list = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(list[0].lastMessage.content, 'Fixed text');
	assert.ok(list[0].lastMessage.editedAt);

	// Partner and outsider cannot edit
	assert.equal((await t.api('PATCH', `/messages/${chatId}/${msgId}`, { token: bob.token, body: { content: 'Hacked' } })).status, 403);
	assert.equal((await t.api('PATCH', `/messages/${chatId}/${msgId}`, { token: cat.token, body: { content: 'Hacked' } })).status, 404);

	// Empty edit rejected
	assert.equal((await t.api('PATCH', `/messages/${chatId}/${msgId}`, { token: ann.token, body: { content: '   ' } })).status, 400);

	// Expired (>15 min) rejected
	await Message.collection.updateOne(
		{ _id: new mongoose.Types.ObjectId(msgId) },
		{ $set: { createdAt: new Date(Date.now() - 16 * 60 * 1000) } }
	);
	assert.equal((await t.api('PATCH', `/messages/${chatId}/${msgId}`, { token: ann.token, body: { content: 'Too late' } })).status, 400);
});

test('B3: delete for me vs delete for everyone removes attachments from disk and updates chat preview', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];

	// Upload a file to test disk removal on delete for everyone
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('files', new Blob(['temp-file'], { type: 'text/plain' }), 'disposable.txt');
	const upRes = await fetch(`${t.url}/api/messages/attachments`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${ann.token}` },
		body: form,
	});
	const uploadedMsg = (await upRes.json()).message;
	const diskPath = path.join(UPLOAD_DIR, path.basename(uploadedMsg.attachments[0].url));
	assert.equal(fs.existsSync(diskPath), true);

	// Bob tries to delete Ann's message for everyone -> 403
	assert.equal((await t.api('DELETE', `/messages/${chatId}/${uploadedMsg._id}?scope=everyone`, { token: bob.token })).status, 403);
	// Cat (stranger) -> 404
	assert.equal((await t.api('DELETE', `/messages/${chatId}/${uploadedMsg._id}?scope=everyone`, { token: cat.token })).status, 404);

	// Ann deletes for everyone -> live event, preview updated, file removed from disk
	const bobDel = t.waitFor(b, 'messageDeleted');
	const delAck = await new Promise((r) => a.emit('deleteMessage', { chatId, messageId: uploadedMsg._id, scope: 'everyone' }, r));
	assert.equal(delAck.ok, true);
	const delEvt = await bobDel;
	assert.equal(delEvt.scope, 'everyone');
	assert.equal(fs.existsSync(diskPath), false);

	const bobChats = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(bobChats[0].lastMessage.deletedForEveryone, true);
	assert.equal(bobChats[0].lastMessage.content, '');

	// "Delete for me" hides only for the deleter
	const keepId = '65f200000000000000000020';
	await new Promise((r) => b.emit('newMessage', { chatId, message: 'Keep for Ann only', _id: keepId }, r));
	await t.api('DELETE', `/messages/${chatId}/${keepId}?scope=me`, { token: bob.token });
	const bobMsgs = (await t.api('GET', `/messages/${chatId}`, { token: bob.token })).body.messages;
	const annMsgs = (await t.api('GET', `/messages/${chatId}`, { token: ann.token })).body.messages;
	assert.equal(bobMsgs.some((m) => m._id === keepId), false);
	assert.equal(annMsgs.some((m) => m._id === keepId), true);

	// Expired (>1 hr) delete for everyone is refused
	const oldId = '65f200000000000000000021';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Old message', _id: oldId }, r));
	await Message.collection.updateOne(
		{ _id: new mongoose.Types.ObjectId(oldId) },
		{ $set: { createdAt: new Date(Date.now() - 61 * 60 * 1000) } }
	);
	assert.equal((await t.api('DELETE', `/messages/${chatId}/${oldId}?scope=everyone`, { token: ann.token })).status, 400);
});

test('B5: paginated text search finds unloaded older messages and jumps to them with until', async () => {
	const a = await t.socketFor(ann.token);
	const oldHitId = '65f200000000000000000030';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'Oldest telescope finding', _id: oldHitId }, r));

	// Push 55 newer messages so oldHitId falls off the default latest 50 page
	for (let i = 1; i <= 55; i++) {
		const msg = i === 10 || i === 50 ? `Recent telescope note #${i}` : `Filler message #${i}`;
		await new Promise((r) => a.emit('newMessage', { chatId, message: msg }, r));
	}

	const page1 = (await t.api('GET', `/messages/${chatId}?limit=50`, { token: ann.token })).body;
	assert.equal(page1.messages.some((m) => m._id === oldHitId), false);

	// Search returns 3 matches paginated by limit=2
	const s1 = await t.api('GET', `/messages/${chatId}/search?q=telescope&page=1&limit=2`, { token: ann.token });
	assert.equal(s1.status, 200);
	assert.equal(s1.body.total, 3);
	assert.equal(s1.body.results.length, 2);
	assert.equal(s1.body.hasMore, true);

	const s2 = await t.api('GET', `/messages/${chatId}/search?q=telescope&page=2&limit=2`, { token: ann.token });
	assert.equal(s2.status, 200);
	assert.equal(s2.body.results.length, 1);
	assert.equal(s2.body.results[0]._id, oldHitId);
	assert.equal(s2.body.hasMore, false);

	// Outsider cannot search
	assert.equal((await t.api('GET', `/messages/${chatId}/search?q=telescope`, { token: cat.token })).status, 404);

	// Jump loads unloaded oldHitId and fills up to the oldest loaded message
	const jumped = await t.api('GET', `/messages/${chatId}?until=${oldHitId}&before=${page1.messages[0]._id}`, { token: ann.token });
	assert.equal(jumped.status, 200);
	assert.equal(jumped.body.messages.some((m) => m._id === oldHitId), true);
});
