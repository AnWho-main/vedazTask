const Message = require('../models/message.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { isId, requireChatFor } = require('../utils/chatAccess');
const { toMessageDto } = require('../utils/messageDto');
const { kindOfMime } = require('../middleware/upload');
const {
	createMessage,
	advanceStatus,
	reactToMessage,
	editMessage,
	deleteMessage,
	REPLY_POPULATE,
} = require('../services/messageService');

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const JUMP_MAX = 500;
const SEARCH_DEFAULT_LIMIT = 20;
const SEARCH_MAX_LIMIT = 50;

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const olderThan = (cursor) => ({ $or: [{ createdAt: { $lt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }] });
const newerOrEqual = (cursor) => ({ $or: [{ createdAt: { $gt: cursor.createdAt } }, { createdAt: cursor.createdAt, _id: { $gte: cursor._id } }] });

// GET /api/messages/:chatId?limit=50&before=<messageId>&until=<messageId>
// Returns one page of messages, oldest first. `before` is the id of the oldest message you already have.
// `until` loads from 15 messages before `until` up to `before` (for jumping to a reply or search hit).
const listMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const baseFilter = { chat: chat._id, deletedFor: { $ne: req.user._id } };

	let beforeCursor = null;
	if (req.query.before) {
		if (!isId(req.query.before)) throw new HttpError(400, 'Unknown "before" message');
		beforeCursor = await Message.findOne({ _id: req.query.before, chat: chat._id }, { createdAt: 1 }).lean();
		if (!beforeCursor) throw new HttpError(400, 'Unknown "before" message');
	}

	if (req.query.until) {
		if (!isId(req.query.until)) throw new HttpError(400, 'Invalid target message id');
		const target = await Message.findOne({ _id: req.query.until, ...baseFilter }, { createdAt: 1 }).lean();
		if (!target) throw new HttpError(404, 'Message not found');

		const contextBefore = await Message.find({ ...baseFilter, ...olderThan(target) })
			.sort({ createdAt: -1, _id: -1 })
			.limit(15)
			.select({ createdAt: 1 })
			.lean();
		const anchor = contextBefore[contextBefore.length - 1] || target;
		const andClauses = [newerOrEqual(anchor)];
		if (beforeCursor) andClauses.push(olderThan(beforeCursor));

		const rows = await Message.find({ ...baseFilter, $and: andClauses })
			.sort({ createdAt: 1, _id: 1 })
			.limit(JUMP_MAX + 1)
			.populate('replyTo', REPLY_POPULATE)
			.lean();

		if (rows.length <= JUMP_MAX) {
			const hasMore = !!(await Message.exists({ ...baseFilter, ...olderThan(anchor) }));
			return res.json({ success: true, messages: rows.map((m) => toMessageDto(m, req.user._id)), hasMore });
		}

		// Very large gap (>500 messages): return a 50-message window around the target
		const beforeTarget = await Message.find({ ...baseFilter, ...olderThan(target) })
			.sort({ createdAt: -1, _id: -1 })
			.limit(25)
			.populate('replyTo', REPLY_POPULATE)
			.lean();
		const fromTarget = await Message.find({ ...baseFilter, ...newerOrEqual(target) })
			.sort({ createdAt: 1, _id: 1 })
			.limit(25)
			.populate('replyTo', REPLY_POPULATE)
			.lean();
		const windowRows = [...beforeTarget.reverse(), ...fromTarget];
		const oldestShown = windowRows[0] || target;
		const hasMore = !!(await Message.exists({ ...baseFilter, ...olderThan(oldestShown) }));
		return res.json({ success: true, messages: windowRows.map((m) => toMessageDto(m, req.user._id)), hasMore });
	}

	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
	const filter = beforeCursor ? { ...baseFilter, ...olderThan(beforeCursor) } : baseFilter;
	const page = await Message.find(filter)
		.sort({ createdAt: -1, _id: -1 })
		.limit(limit + 1)
		.populate('replyTo', REPLY_POPULATE)
		.lean();
	const hasMore = page.length > limit;
	const messages = page.slice(0, limit).reverse().map((m) => toMessageDto(m, req.user._id));
	res.json({ success: true, messages, hasMore });
});

// GET /api/messages/:chatId/search?q=<query>&page=1&limit=20
const searchMessages = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
	const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || SEARCH_DEFAULT_LIMIT, 1), SEARCH_MAX_LIMIT);
	if (!q) return res.json({ success: true, results: [], total: 0, page, hasMore: false });

	const base = { chat: chat._id, deletedFor: { $ne: req.user._id }, deletedForEveryone: { $ne: true } };
	const skip = (page - 1) * limit;

	// Use the MongoDB text index first; fall back to escaped substring regex if stemming finds 0 matches (e.g. partial words)
	let filter = { ...base, $text: { $search: q } };
	let total = await Message.countDocuments(filter);
	if (total === 0) {
		filter = { ...base, content: { $regex: escapeRegex(q), $options: 'i' } };
		total = await Message.countDocuments(filter);
	}

	const rows = await Message.find(filter)
		.sort({ createdAt: -1, _id: -1 })
		.skip(skip)
		.limit(limit)
		.populate('replyTo', REPLY_POPULATE)
		.lean();

	res.json({
		success: true,
		results: rows.map((m) => toMessageDto(m, req.user._id)),
		total,
		page,
		hasMore: skip + rows.length < total,
	});
});

// PUT /api/messages/read/:chatId: I opened the chat, so everything the other person sent is read
const markChatRead = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const updated = await advanceStatus({ chatId: chat._id, receiverId: req.user._id, status: 'read' });
	res.json({ success: true, updated: updated.length });
});

// POST /api/messages/attachments (multipart: chatId, content?, id?, files[])
const sendAttachments = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.body.chatId, req.user._id);
	const files = req.files || [];
	if (!files.length) throw new HttpError(400, 'Please choose at least one file');
	const attachments = files.map((f) => ({
		url: `/uploads/${f.filename}`,
		name: f.originalname,
		kind: kindOfMime(f.mimetype),
		mimetype: f.mimetype,
		size: f.size,
	}));
	const { dto } = await createMessage({
		chat,
		senderId: req.user._id,
		id: req.body.id,
		content: String(req.body.content || '').trim().slice(0, 4000),
		attachments,
		replyToId: req.body.replyTo || null,
	});
	res.status(201).json({ success: true, message: dto });
});

// PUT /api/messages/:chatId/:messageId/reaction { emoji }
const reactMessage = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const result = await reactToMessage({
		chat,
		messageId: req.params.messageId,
		userId: req.user._id,
		emoji: req.body?.emoji,
	});
	res.json({ success: true, ...result });
});

// PATCH /api/messages/:chatId/:messageId { content }
const editMessageHandler = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const result = await editMessage({
		chat,
		messageId: req.params.messageId,
		userId: req.user._id,
		content: req.body?.content,
	});
	res.json({ success: true, ...result });
});

// DELETE /api/messages/:chatId/:messageId?scope=me|everyone
const deleteMessageHandler = asyncHandler(async (req, res) => {
	const chat = await requireChatFor(req.params.chatId, req.user._id);
	const scope = req.query.scope || req.body?.scope || 'me';
	const result = await deleteMessage({
		chat,
		messageId: req.params.messageId,
		userId: req.user._id,
		scope,
	});
	res.json({ success: true, ...result });
});

module.exports = {
	listMessages,
	searchMessages,
	markChatRead,
	sendAttachments,
	reactMessage,
	editMessage: editMessageHandler,
	deleteMessage: deleteMessageHandler,
};
