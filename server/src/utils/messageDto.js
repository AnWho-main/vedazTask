const toReplySnapshot = (reply, viewerId = null) => {
	if (!reply) return null;
	if (typeof reply !== 'object' || !reply._id) {
		return { _id: String(reply), sender: '', content: '', hasAttachments: false, attachmentKind: null, deleted: true };
	}
	const deleted =
		!!reply.deletedForEveryone ||
		(!!viewerId && Array.isArray(reply.deletedFor) && reply.deletedFor.some((u) => String(u) === String(viewerId)));
	return {
		_id: String(reply._id),
		sender: String(reply.sender?._id || reply.sender),
		content: deleted ? '' : reply.content || '',
		hasAttachments: deleted ? false : (reply.attachments || []).length > 0,
		attachmentKind: deleted ? null : reply.attachments?.[0]?.kind || null,
		deleted,
	};
};

// The shape of a message on the wire (REST and sockets use the same one)
const toMessageDto = (m, viewerId = null) => {
	const o = typeof m.toObject === 'function' ? m.toObject() : m;
	const deletedForEveryone = !!o.deletedForEveryone;
	return {
		_id: String(o._id),
		chat: String(o.chat),
		sender: String(o.sender?._id || o.sender),
		content: deletedForEveryone ? '' : o.content || '',
		attachments: deletedForEveryone ? [] : o.attachments || [],
		reactions: deletedForEveryone
			? []
			: (o.reactions || []).map((r) => ({
					user: String(r.user?._id || r.user),
					emoji: r.emoji,
			  })),
		replyTo: toReplySnapshot(o.replyTo, viewerId),
		editedAt: o.editedAt || null,
		deletedForEveryone,
		deletedAt: o.deletedAt || null,
		type: o.type || 'text',
		status: o.status,
		createdAt: o.createdAt,
	};
};

module.exports = { toMessageDto, toReplySnapshot };
