const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId, otherChatId, messageId, otherMessageId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
	chatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } })).body.chat._id;
	otherChatId = (await t.api('POST', '/chats', { token: ann.token, body: { userId: cat.user._id } })).body.chat._id;

	const a = await t.socketFor(ann.token);
	messageId = '65f100000000000000000001';
	otherMessageId = '65f100000000000000000002';
	await new Promise((r) => a.emit('newMessage', { chatId, message: 'React to me', _id: messageId }, r));
	await new Promise((r) => a.emit('newMessage', { chatId: otherChatId, message: 'Private to Ann & Cat', _id: otherMessageId }, r));
});

after(() => t.stop());

test('reactions sync live across both users and multiple tabs, enforce one per user, and persist on reload', async () => {
	const [annTab1, annTab2, bobSock] = await Promise.all([
		t.socketFor(ann.token),
		t.socketFor(ann.token),
		t.socketFor(bob.token),
	]);

	// Ann adds 👍: Bob and Ann's second tab both receive it live
	const bobGot1 = t.waitFor(bobSock, 'messageReaction');
	const ann2Got1 = t.waitFor(annTab2, 'messageReaction');
	const ack1 = await new Promise((r) => annTab1.emit('reactMessage', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(ack1.ok, true);
	assert.deepEqual(ack1.reactions, [{ user: ann.user._id, emoji: '👍' }]);
	assert.deepEqual(await bobGot1, { chatId, messageId, reactions: [{ user: ann.user._id, emoji: '👍' }] });
	assert.deepEqual(await ann2Got1, { chatId, messageId, reactions: [{ user: ann.user._id, emoji: '👍' }] });

	// Bob also adds 👍
	const annGot2 = t.waitFor(annTab1, 'messageReaction');
	const ack2 = await new Promise((r) => bobSock.emit('reactMessage', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(ack2.ok, true);
	assert.equal((await annGot2).reactions.length, 2);

	// Bob changes his reaction to ❤️ (still only 1 reaction per user)
	const annGot3 = t.waitFor(annTab1, 'messageReaction');
	const ack3 = await new Promise((r) => bobSock.emit('reactMessage', { chatId, messageId, emoji: '❤️' }, r));
	assert.equal(ack3.ok, true);
	const afterChange = (await annGot3).reactions;
	assert.deepEqual(afterChange, [
		{ user: ann.user._id, emoji: '👍' },
		{ user: bob.user._id, emoji: '❤️' },
	]);

	// Ann toggles off 👍 by sending 👍 again; Bob's ❤️ stays
	const bobGot4 = t.waitFor(bobSock, 'messageReaction');
	const ack4 = await new Promise((r) => annTab1.emit('reactMessage', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(ack4.ok, true);
	assert.deepEqual(await bobGot4, { chatId, messageId, reactions: [{ user: bob.user._id, emoji: '❤️' }] });

	// Survives a reload via GET /api/messages/:chatId
	const reloaded = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.equal(reloaded.status, 200);
	const msg = reloaded.body.messages.find((m) => m._id === messageId);
	assert.deepEqual(msg.reactions, [{ user: bob.user._id, emoji: '❤️' }]);
});

test('REST reaction endpoint sets, supports compound emojis, and clears with null', async () => {
	const bobSock = await t.socketFor(bob.token);

	const live1 = t.waitFor(bobSock, 'messageReaction');
	const setRes = await t.api('PUT', `/messages/${chatId}/${messageId}/reaction`, {
		token: ann.token,
		body: { emoji: '❤️‍🔥' },
	});
	assert.equal(setRes.status, 200);
	assert.equal((await live1).reactions.some((r) => r.user === ann.user._id && r.emoji === '❤️‍🔥'), true);

	const live2 = t.waitFor(bobSock, 'messageReaction');
	const clearRes = await t.api('PUT', `/messages/${chatId}/${messageId}/reaction`, {
		token: ann.token,
		body: { emoji: null },
	});
	assert.equal(clearRes.status, 200);
	assert.equal((await live2).reactions.some((r) => r.user === ann.user._id), false);
});

test('rejects unauthenticated, outsider, cross-chat, and invalid emoji reactions', async () => {
	assert.equal((await t.api('PUT', `/messages/${chatId}/${messageId}/reaction`, { body: { emoji: '👍' } })).status, 401);

	// Cat is not in Ann<->Bob chat
	assert.equal(
		(await t.api('PUT', `/messages/${chatId}/${messageId}/reaction`, { token: cat.token, body: { emoji: '👍' } })).status,
		404
	);
	const catSock = await t.socketFor(cat.token);
	const outsiderAck = await new Promise((r) => catSock.emit('reactMessage', { chatId, messageId, emoji: '👍' }, r));
	assert.equal(outsiderAck.ok, false);

	// Bob is in Ann<->Bob chat, NOT Ann<->Cat chat, so cannot react to otherMessageId
	assert.equal(
		(await t.api('PUT', `/messages/${chatId}/${otherMessageId}/reaction`, { token: bob.token, body: { emoji: '👍' } })).status,
		404
	);
	const bobSock = await t.socketFor(bob.token);
	const crossChatAck = await new Promise((r) => bobSock.emit('reactMessage', { chatId, messageId: otherMessageId, emoji: '👍' }, r));
	assert.equal(crossChatAck.ok, false);

	// Invalid message id
	assert.equal(
		(await t.api('PUT', `/messages/${chatId}/not-an-id/reaction`, { token: ann.token, body: { emoji: '👍' } })).status,
		400
	);

	// Invalid emoji inputs (text, HTML, multi-emoji, digits)
	for (const badEmoji of ['hello', '<script>', '👍😂', '123', '👍'.repeat(10)]) {
		const res = await t.api('PUT', `/messages/${chatId}/${messageId}/reaction`, {
			token: ann.token,
			body: { emoji: badEmoji },
		});
		assert.equal(res.status, 400, `expected 400 for ${badEmoji}`);
		const ack = await new Promise((r) => bobSock.emit('reactMessage', { chatId, messageId, emoji: badEmoji }, r));
		assert.equal(ack.ok, false, `expected ack.ok=false for ${badEmoji}`);
	}
});
