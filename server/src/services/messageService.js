const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { isId, otherParticipant } = require('../utils/chatAccess');
const { UPLOAD_DIR } = require('../middleware/upload');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };
const MAX_LENGTH = 4000;
const EDIT_WINDOW_MS = 15 * 60 * 1000;
const DELETE_FOR_EVERYONE_WINDOW_MS = 60 * 60 * 1000;
const REPLY_POPULATE = 'sender content attachments deletedForEveryone deletedFor';
const MAX_EMOJI_LENGTH = 16;
const graphemeSegmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Validates that a reaction is a single emoji grapheme (blocks plain text, HTML, or multi-emoji strings). */
const isValidReactionEmoji = (value) => {
	if (typeof value !== 'string') return false;
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > MAX_EMOJI_LENGTH) return false;
	if ([...graphemeSegmenter.segment(trimmed)].length !== 1) return false;
	return /\p{Extended_Pictographic}/u.test(trimmed) && !/[<>\s\x00-\x1f]/.test(trimmed);
};

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [], replyToId = null }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new Error('Message id already used');
	} else {
		let validReplyId = null;
		if (replyToId) {
			if (!isId(replyToId)) throw new HttpError(400, 'Invalid reply message id');
			const original = await Message.findOne({ _id: replyToId, chat: chat._id }, { _id: 1 }).lean();
			if (!original) throw new HttpError(404, 'Replied message not found in this chat');
			validReplyId = original._id;
		}
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments, replyTo: validReplyId });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	if (message.replyTo) await message.populate('replyTo', REPLY_POPULATE);
	const dto = toMessageDto(message, senderId);
	const receiverId = otherParticipant(chat, senderId);
	emitToUser(senderId, 'messageSent', dto);
	emitToUser(receiverId, 'newMessageReceived', toMessageDto(message, receiverId));
	return { message, dto };
};

/** Moves messages forward to `status` (never backwards) and tells their senders. Returns the ids that changed. */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
	const filter = {
		chat: chatId,
		sender: { $ne: receiverId },
		status: { $in: Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s] < STATUS_RANK[status]) },
	};
	if (messageIds) filter._id = { $in: messageIds.filter((id) => mongoose.isValidObjectId(id)) };

	const rows = await Message.find(filter, { _id: 1, sender: 1 }).lean();
	if (!rows.length) return [];
	await Message.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { status } });

	const bySender = new Map();
	for (const row of rows) {
		const key = String(row.sender);
		bySender.set(key, [...(bySender.get(key) || []), String(row._id)]);
	}
	for (const [senderId, ids] of bySender) {
		emitToUser(senderId, 'messages_status', { chatId: String(chatId), messageIds: ids, status });
	}
	return rows.map((r) => String(r._id));
};

/**
 * Sets, changes, or removes a user's reaction on a message in `chat` (at most one reaction per user per message).
 * Passing the user's current emoji or an empty/null emoji removes their reaction; a different emoji replaces it.
 * Broadcasts `messageReaction` to all participants (so both the partner and the user's other open tabs stay in sync).
 */
const reactToMessage = async ({ chat, messageId, userId, emoji }) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const wantsClear = emoji === null || emoji === undefined || (typeof emoji === 'string' && emoji.trim() === '');
	const cleanEmoji = wantsClear ? '' : typeof emoji === 'string' ? emoji.trim() : '';
	if (!wantsClear && !isValidReactionEmoji(cleanEmoji)) {
		throw new HttpError(400, 'Invalid reaction emoji');
	}

	const existing = await Message.findOne({ _id: messageId, chat: chat._id }, { reactions: 1, deletedForEveryone: 1, deletedFor: 1 }).lean();
	if (!existing) throw new HttpError(404, 'Message not found');
	if (existing.deletedForEveryone || (existing.deletedFor || []).some((u) => String(u) === String(userId))) {
		throw new HttpError(400, 'Cannot react to a deleted message');
	}

	const userObjectId = new mongoose.Types.ObjectId(String(userId));
	const current = (existing.reactions || []).find((r) => String(r.user) === String(userId));
	const shouldRemove = wantsClear || current?.emoji === cleanEmoji;

	const updated = shouldRemove
		? await Message.findOneAndUpdate({ _id: messageId, chat: chat._id }, { $pull: { reactions: { user: userObjectId } } }, { new: true })
		: await Message.findOneAndUpdate(
				{ _id: messageId, chat: chat._id },
				[
					{
						$set: {
							reactions: {
								$concatArrays: [
									{
										$filter: {
											input: { $ifNull: ['$reactions', []] },
											cond: { $ne: ['$$this.user', userObjectId] },
										},
									},
									[{ user: userObjectId, emoji: cleanEmoji }],
								],
							},
						},
					},
				],
				{ new: true }
		  );

	const reactions = toMessageDto(updated).reactions;
	const payload = { chatId: String(chat._id), messageId: String(updated._id), reactions };
	for (const participantId of chat.participants) {
		emitToUser(String(participantId), 'messageReaction', payload);
	}
	return payload;
};

/** Edits the text of a message sent by `userId` within the 15-minute edit window and notifies both participants. */
const editMessage = async ({ chat, messageId, userId, content }) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const clean = typeof content === 'string' ? content.trim() : '';
	if (!clean) throw new HttpError(400, 'Message cannot be empty');
	if (clean.length > MAX_LENGTH) throw new HttpError(400, `Message is too long (max ${MAX_LENGTH} characters)`);

	const msg = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!msg) throw new HttpError(404, 'Message not found');
	if (String(msg.sender) !== String(userId)) throw new HttpError(403, 'Only the sender can edit this message');
	if (msg.deletedForEveryone || (msg.deletedFor || []).some((u) => String(u) === String(userId))) {
		throw new HttpError(400, 'Deleted messages cannot be edited');
	}
	if (Date.now() - new Date(msg.createdAt).getTime() > EDIT_WINDOW_MS) {
		throw new HttpError(400, 'Edit window (15 minutes) has expired');
	}

	msg.content = clean;
	msg.editedAt = new Date();
	await msg.save();

	const payload = {
		chatId: String(chat._id),
		messageId: String(msg._id),
		content: msg.content,
		editedAt: msg.editedAt,
	};
	for (const participantId of chat.participants) {
		emitToUser(String(participantId), 'messageEdited', payload);
	}
	return payload;
};

const removeAttachmentFiles = async (attachments = []) => {
	for (const att of attachments) {
		if (!att?.url || !att.url.startsWith('/uploads/')) continue;
		const safePath = path.join(UPLOAD_DIR, path.basename(att.url));
		await fs.promises.unlink(safePath).catch(() => {});
	}
};

const latestSummaryForUser = async (chatId, userId) => {
	const me = new mongoose.Types.ObjectId(String(userId));
	const [last, unreadCount] = await Promise.all([
		Message.findOne({ chat: chatId, deletedFor: { $ne: me } }).sort({ createdAt: -1, _id: -1 }).lean(),
		Message.countDocuments({ chat: chatId, sender: { $ne: me }, status: { $ne: 'read' }, deletedFor: { $ne: me }, deletedForEveryone: { $ne: true } }),
	]);
	if (!last) return { lastMessage: null, unreadCount };
	const deleted = !!last.deletedForEveryone;
	return {
		lastMessage: {
			_id: String(last._id),
			content: deleted ? '' : last.content || '',
			hasAttachments: deleted ? false : (last.attachments || []).length > 0,
			senderId: String(last.sender),
			status: last.status,
			editedAt: last.editedAt || null,
			deletedForEveryone: deleted,
			createdAt: last.createdAt,
		},
		unreadCount,
	};
};

/**
 * Deletes a message either "for me" (hidden for `userId` only) or "for everyone" (sender only, within 1 hour;
 * removes uploaded attachment files from disk and marks the message deleted for all participants).
 */
const deleteMessage = async ({ chat, messageId, userId, scope }) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	if (scope !== 'me' && scope !== 'everyone') throw new HttpError(400, 'Invalid delete scope');

	const msg = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!msg) throw new HttpError(404, 'Message not found');

	const userObjectId = new mongoose.Types.ObjectId(String(userId));

	if (scope === 'me') {
		await Message.updateOne({ _id: msg._id }, { $addToSet: { deletedFor: userObjectId } });
		const summary = await latestSummaryForUser(chat._id, userId);
		const payload = { chatId: String(chat._id), messageId: String(msg._id), scope: 'me', ...summary };
		emitToUser(String(userId), 'messageDeleted', payload);
		return payload;
	}

	if (String(msg.sender) !== String(userId)) throw new HttpError(403, 'Only the sender can delete for everyone');
	if (Date.now() - new Date(msg.createdAt).getTime() > DELETE_FOR_EVERYONE_WINDOW_MS) {
		throw new HttpError(400, 'Delete for everyone window (1 hour) has expired');
	}

	const attachmentsToRemove = msg.attachments || [];
	if (!msg.deletedForEveryone) {
		msg.deletedForEveryone = true;
		msg.deletedAt = new Date();
		msg.content = '';
		msg.attachments = [];
		msg.reactions = [];
		await msg.save();
		await removeAttachmentFiles(attachmentsToRemove);
	}

	const payload = { chatId: String(chat._id), messageId: String(msg._id), scope: 'everyone', deletedAt: msg.deletedAt };
	for (const participantId of chat.participants) {
		emitToUser(String(participantId), 'messageDeleted', payload);
	}
	return payload;
};

module.exports = {
	createMessage,
	advanceStatus,
	reactToMessage,
	editMessage,
	deleteMessage,
	isValidReactionEmoji,
	REPLY_POPULATE,
	EDIT_WINDOW_MS,
	DELETE_FOR_EVERYONE_WINDOW_MS,
	isOnline,
};
