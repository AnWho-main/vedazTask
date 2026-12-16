import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Message, MessageReaction, MessageStatus, ReplySnapshot } from '~/types';
import { makeMessageId, mergeMessages } from '~/utils/messages';
import { toast } from 'sonner';

const SEND_TIMEOUT_MS = 10_000;

type Pending = { text: string; replyTo?: ReplySnapshot | null };

export interface SearchResponse {
	results: Message[];
	total: number;
	page: number;
	hasMore: boolean;
}

/**
 * Everything about one open conversation: its messages, sending (optimistic, with retry), ticks, typing.
 *
 * Sending: the message is shown at once as "sending" with an id made in the browser. The server saves it with the same
 * id and answers with `messageSent` ("sent"). No answer in 10 s -> "failed", and the retry button sends the same id again
 * (the server stores a message id only once, so a retry can never duplicate it).
 */
export const useConversation = (chatId: string) => {
	const { user } = useAuth();
	const { socket } = useSocket();
	const [messages, setMessages] = useState<Message[]>([]);
	const [hasMore, setHasMore] = useState(false);
	const [loadingOlder, setLoadingOlder] = useState(false);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [partnerTyping, setPartnerTyping] = useState(false);
	const pending = useRef(new Map<string, Pending>());
	const typingTimer = useRef<ReturnType<typeof setTimeout>>();
	const messagesRef = useRef<Message[]>([]);
	messagesRef.current = messages;
	const me = user?._id ?? '';

	const setStatus = useCallback((id: string, status: MessageStatus, onlyIf?: MessageStatus[]) => {
		setMessages((prev) => prev.map((m) => (m._id === id && (!onlyIf || onlyIf.includes(m.status)) ? { ...m, status } : m)));
	}, []);

	/** Tells the server that I have seen the partner's messages that are not yet "read" */
	const reportRead = useCallback(
		(list: Message[]) => {
			const ids = list.filter((m) => m.sender !== me && m.status !== 'read' && !m.deletedForEveryone).map((m) => m._id);
			if (ids.length && socket && document.visibilityState === 'visible') socket.emit('messages_read', { chatId, messageIds: ids });
		},
		[socket, chatId, me]
	);

	// Loads the latest page. Messages still being sent stay in the list.
	const load = useCallback(async () => {
		const { data } = await api.get(`/messages/${chatId}`);
		setHasMore(!!data.hasMore);
		setMessages((prev) => mergeMessages(data.messages as Message[], prev.filter((m) => m.status === 'sending' || m.status === 'failed')));
		reportRead(data.messages);
	}, [chatId, reportRead]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(null);
		setMessages([]);
		setHasMore(false);
		setPartnerTyping(false);
		load()
			.catch((err) => !cancelled && setError(errorMessage(err, 'Could not load messages')))
			.finally(() => !cancelled && setLoading(false));
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [chatId, !!socket]);

	// After a lost connection comes back, fetch what was missed meanwhile
	useEffect(() => {
		if (!socket) return;
		const onReconnect = () => load().catch(() => {});
		socket.io.on('reconnect', onReconnect);
		return () => {
			socket.io.off('reconnect', onReconnect);
		};
	}, [socket, load]);

	// coming back to this tab: what arrived meanwhile is now read
	useEffect(() => {
		const onVisible = () => reportRead(messagesRef.current);
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	}, [reportRead]);

	useSocketEvent<Message>('messageSent', (msg) => {
		if (msg.chat !== chatId) return;
		pending.current.delete(msg._id);
		setMessages((prev) => mergeMessages(prev, [msg]));
	});

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		if (msg.chat !== chatId) return;
		setMessages((prev) => mergeMessages(prev, [msg]));
		setPartnerTyping(false);
	});

	useSocketEvent<{ chatId: string; messageIds: string[]; status: MessageStatus }>('messages_status', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => mergeMessages(prev, prev.filter((m) => e.messageIds.includes(m._id)).map((m) => ({ ...m, status: e.status }))));
	});

	useSocketEvent<{ chatId: string; messageId: string; reactions: MessageReaction[] }>('messageReaction', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => prev.map((m) => (m._id === e.messageId ? { ...m, reactions: e.reactions } : m)));
	});

	useSocketEvent<{ chatId: string; messageId: string; content: string; editedAt: string }>('messageEdited', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) =>
			prev.map((m) => {
				if (m._id === e.messageId) return { ...m, content: e.content, editedAt: e.editedAt };
				if (m.replyTo?._id === e.messageId) return { ...m, replyTo: { ...m.replyTo, content: e.content } };
				return m;
			})
		);
	});

	useSocketEvent<{ chatId: string; messageId: string; scope: 'me' | 'everyone'; deletedAt?: string }>('messageDeleted', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => {
			const updated = e.scope === 'me' ? prev.filter((m) => m._id !== e.messageId) : prev;
			return updated.map((m) => {
				if (e.scope === 'everyone' && m._id === e.messageId) {
					return { ...m, content: '', attachments: [], reactions: [], deletedForEveryone: true, deletedAt: e.deletedAt || new Date().toISOString() };
				}
				if (m.replyTo?._id === e.messageId) {
					return { ...m, replyTo: { ...m.replyTo, content: '', hasAttachments: false, attachmentKind: null, deleted: true } };
				}
				return m;
			});
		});
	});

	useSocketEvent<{ chatId: string; senderId: string }>('typing', (e) => {
		if (e.chatId !== chatId || e.senderId === me) return;
		setPartnerTyping(true);
		clearTimeout(typingTimer.current);
		typingTimer.current = setTimeout(() => setPartnerTyping(false), 6000); // in case "stopTyping" never comes
	});
	useSocketEvent<{ chatId: string }>('stopTyping', (e) => e.chatId === chatId && setPartnerTyping(false));
	useEffect(() => () => clearTimeout(typingTimer.current), []);

	const emitText = useCallback(
		(id: string, text: string, replyToId?: string | null) => {
			if (!socket) return setStatus(id, 'failed');
			socket.timeout(SEND_TIMEOUT_MS).emit(
				'newMessage',
				{ chatId, message: text, _id: id, ...(replyToId ? { replyTo: replyToId } : {}) },
				(err: Error | null, res?: { ok: boolean }) => {
					if (err || !res?.ok) setStatus(id, 'failed', ['sending']);
				}
			);
		},
		[socket, chatId, setStatus]
	);

	// Files and voice notes: a "Sending…" placeholder shows while they upload, then the real message replaces it
	const [uploads, setUploads] = useState<{ id: string; label: string }[]>([]);

	const sendFiles = useCallback(
		async (files: File[] | Blob, type: string, caption = '', replyTo?: ReplySnapshot | null) => {
			const list = Array.isArray(files) ? files : [files];
			if (!list.length) return;
			if (Array.isArray(files) && files.length > 5) return toast.info(`You can only send up to 5 ${type} at a time.`);
			const form = new FormData();
			form.append('chatId', chatId);
			if (caption.trim()) form.append('content', caption.trim());
			if (replyTo?._id) form.append('replyTo', replyTo._id);
			if (Array.isArray(files)) files.forEach((f) => form.append('files', f));
			else {
				// A voice note: named after the format the browser recorded, so it plays everywhere
				const mime = (files.type || 'audio/webm').split(';')[0];
				const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
				form.append('files', files, `${type}_${Date.now()}.${ext}`);
			}
			const uploadId = `upload-${Date.now()}-${Math.random().toString(36).slice(2)}`;
			const label = type === 'audio' ? 'voice message' : `${list.length} ${type.toLowerCase().replace(/s$/, '')}${list.length > 1 ? 's' : ''}`;
			setUploads((prev) => [...prev, { id: uploadId, label }]);
			try {
				const { data } = await api.post('/messages/attachments', form, { timeout: 120_000 });
				setMessages((prev) => mergeMessages(prev, [data.message]));
			} catch (err) {
				toast.error(errorMessage(err, `Failed to send ${type}`));
			} finally {
				setUploads((prev) => prev.filter((u) => u.id !== uploadId));
			}
		},
		[chatId]
	);

	const send = useCallback(
		(text: string, replyTo?: ReplySnapshot | null) => {
			const content = text.trim();
			if (!content) return;
			const id = makeMessageId();
			setMessages((prev) =>
				mergeMessages(prev, [{ _id: id, chat: chatId, sender: me, content, reactions: [], replyTo: replyTo || null, status: 'sending', createdAt: new Date().toISOString() }])
			);
			pending.current.set(id, { text: content, replyTo });
			emitText(id, content, replyTo?._id);
			clearTimeout(typingTimer.current);
			socket?.emit('stopTyping', { chatId });
		},
		[chatId, me, socket, emitText]
	);

	const retry = useCallback(
		(id: string) => {
			const p = pending.current.get(id);
			if (!p) return;
			setStatus(id, 'sending');
			emitText(id, p.text, p.replyTo?._id);
		},
		[setStatus, emitText]
	);

	const react = useCallback(
		async (messageId: string, emoji: string | null) => {
			if (!me) return;
			const target = messagesRef.current.find((m) => m._id === messageId);
			if (!target || target.status === 'sending' || target.status === 'failed' || target.deletedForEveryone) return;

			const previous = target.reactions ?? [];
			const mine = previous.find((r) => r.user === me);
			const shouldRemove = !emoji || mine?.emoji === emoji;
			const optimistic: MessageReaction[] = shouldRemove
				? previous.filter((r) => r.user !== me)
				: [...previous.filter((r) => r.user !== me), { user: me, emoji }];

			const setReactions = (reactions: MessageReaction[]) =>
				setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions } : m)));

			setReactions(optimistic);

			if (socket?.connected) {
				socket.timeout(SEND_TIMEOUT_MS).emit(
					'reactMessage',
					{ chatId, messageId, emoji },
					(err: Error | null, res?: { ok: boolean; reactions?: MessageReaction[]; error?: string }) => {
						if (err || !res?.ok) {
							setReactions(previous);
							toast.error(res?.error || 'Could not update reaction');
							return;
						}
						if (res.reactions) setReactions(res.reactions);
					}
				);
				return;
			}

			try {
				const { data } = await api.put(`/messages/${chatId}/${messageId}/reaction`, { emoji });
				setReactions(data.reactions as MessageReaction[]);
			} catch (err) {
				setReactions(previous);
				toast.error(errorMessage(err, 'Could not update reaction'));
			}
		},
		[chatId, me, socket]
	);

	const edit = useCallback(
		async (messageId: string, nextContent: string): Promise<boolean> => {
			const clean = nextContent.trim();
			if (!clean) {
				toast.error('Message cannot be empty');
				return false;
			}
			if (socket?.connected) {
				return new Promise((resolve) => {
					socket.timeout(SEND_TIMEOUT_MS).emit(
						'editMessage',
						{ chatId, messageId, content: clean },
						(err: Error | null, res?: { ok: boolean; message?: { content: string; editedAt: string }; error?: string }) => {
							if (err || !res?.ok) {
								toast.error(res?.error || 'Could not edit message');
								resolve(false);
								return;
							}
							if (res.message) {
								setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, content: res.message!.content, editedAt: res.message!.editedAt } : m)));
							}
							resolve(true);
						}
					);
				});
			}
			try {
				const { data } = await api.patch(`/messages/${chatId}/${messageId}`, { content: clean });
				setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, content: data.content, editedAt: data.editedAt } : m)));
				return true;
			} catch (err) {
				toast.error(errorMessage(err, 'Could not edit message'));
				return false;
			}
		},
		[chatId, socket]
	);

	const remove = useCallback(
		async (messageId: string, scope: 'me' | 'everyone'): Promise<boolean> => {
			if (socket?.connected) {
				return new Promise((resolve) => {
					socket.timeout(SEND_TIMEOUT_MS).emit(
						'deleteMessage',
						{ chatId, messageId, scope },
						(err: Error | null, res?: { ok: boolean; error?: string }) => {
							if (err || !res?.ok) {
								toast.error(res?.error || 'Could not delete message');
								resolve(false);
								return;
							}
							resolve(true);
						}
					);
				});
			}
			try {
				await api.delete(`/messages/${chatId}/${messageId}?scope=${scope}`);
				if (scope === 'me') setMessages((prev) => prev.filter((m) => m._id !== messageId));
				else setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, content: '', attachments: [], reactions: [], deletedForEveryone: true } : m)));
				return true;
			} catch (err) {
				toast.error(errorMessage(err, 'Could not delete message'));
				return false;
			}
		},
		[chatId, socket]
	);

	const loadOlder = useCallback(async () => {
		if (!hasMore || loadingOlder) return;
		const oldest = messagesRef.current.find((m) => m.status !== 'sending' && m.status !== 'failed');
		if (!oldest) return;
		setLoadingOlder(true);
		try {
			const { data } = await api.get(`/messages/${chatId}?before=${oldest._id}`);
			setHasMore(!!data.hasMore);
			setMessages((prev) => mergeMessages(data.messages as Message[], prev));
			reportRead(data.messages);
		} catch (err) {
			toast.error(errorMessage(err, 'Could not load older messages'));
		} finally {
			setLoadingOlder(false);
		}
	}, [chatId, hasMore, loadingOlder, reportRead]);

	const jumpToMessage = useCallback(
		async (messageId: string): Promise<boolean> => {
			if (messagesRef.current.some((m) => m._id === messageId)) return true;
			const oldest = messagesRef.current.find((m) => m.status !== 'sending' && m.status !== 'failed');
			try {
				const params = new URLSearchParams({ until: messageId });
				if (oldest) params.set('before', oldest._id);
				const { data } = await api.get(`/messages/${chatId}?${params.toString()}`);
				const loaded = data.messages as Message[];
				setHasMore(!!data.hasMore);
				setMessages((prev) => mergeMessages(loaded, prev));
				reportRead(loaded);
				return loaded.some((m) => m._id === messageId) || messagesRef.current.some((m) => m._id === messageId);
			} catch (err) {
				toast.error(errorMessage(err, 'Original message is no longer available'));
				return false;
			}
		},
		[chatId, reportRead]
	);

	const search = useCallback(
		async (query: string, page = 1): Promise<SearchResponse> => {
			const { data } = await api.get(`/messages/${chatId}/search`, { params: { q: query, page } });
			return { results: data.results as Message[], total: data.total, page: data.page, hasMore: data.hasMore };
		},
		[chatId]
	);

	// "typing…" for the partner: sent at most every 2.5 s while I type, and "stopTyping" 2 s after the last key
	const lastTypingSent = useRef(0);
	const stopTimer = useRef<ReturnType<typeof setTimeout>>();
	const notifyTyping = useCallback(() => {
		const now = Date.now();
		if (now - lastTypingSent.current > 2500) {
			lastTypingSent.current = now;
			socket?.emit('typing', { chatId });
		}
		clearTimeout(stopTimer.current);
		stopTimer.current = setTimeout(() => {
			lastTypingSent.current = 0;
			socket?.emit('stopTyping', { chatId });
		}, 2000);
	}, [socket, chatId]);
	useEffect(() => () => clearTimeout(stopTimer.current), [chatId]);

	return {
		messages,
		uploads,
		loading,
		hasMore,
		loadingOlder,
		error,
		partnerTyping,
		send,
		sendFiles,
		retry,
		react,
		edit,
		remove,
		loadOlder,
		jumpToMessage,
		search,
		notifyTyping,
	};
};
