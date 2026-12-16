export interface User {
	_id: string;
	name: string;
	email?: string;
	avatarUrl?: string;
	about?: string;
	lastSeenAt?: string | null;
}

export type MessageStatus = 'sending' | 'failed' | 'sent' | 'delivered' | 'read';

export interface Attachment {
	url: string;
	name?: string;
	kind?: 'image' | 'video' | 'audio' | 'file';
	mimetype?: string;
	size?: number;
}

export interface MessageReaction {
	user: string;
	emoji: string;
}

export interface ReplySnapshot {
	_id: string;
	sender: string;
	content: string;
	hasAttachments: boolean;
	attachmentKind?: 'image' | 'video' | 'audio' | 'file' | null;
	deleted?: boolean;
}

export interface Message {
	_id: string;
	chat: string;
	/** the sender's user id */
	sender: string;
	content: string;
	attachments?: Attachment[];
	reactions?: MessageReaction[];
	replyTo?: ReplySnapshot | null;
	editedAt?: string | null;
	deletedForEveryone?: boolean;
	deletedAt?: string | null;
	type?: 'text';
	status: MessageStatus;
	createdAt: string;
}

export interface Partner extends User {
	online?: boolean;
}

export interface LastMessage {
	_id?: string;
	content: string;
	hasAttachments: boolean;
	senderId: string;
	status: MessageStatus;
	editedAt?: string | null;
	deletedForEveryone?: boolean;
	createdAt: string;
}

export interface ChatSummary {
	_id: string;
	partner: Partner | null;
	lastActivityAt: string;
	lastMessage?: LastMessage | null;
	unreadCount?: number;
}
