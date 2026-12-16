import { Ban, Check, CheckCheck, Clock, LoaderCircle, MoreVertical, Pencil, Reply, Search, SmilePlus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MdArrowBack, MdAttachFile, MdDelete, MdFileCopy, MdImage, MdMic, MdPause, MdSend, MdVideocam } from 'react-icons/md';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { Skeleton } from '~/components/ui/skeleton';
import { ChatComposer, composerActionClass, composerIconClass } from '~/components/chat-composer';
import { ChatSearchBar } from '~/components/ChatSearchBar';
import { ImagePreviewModal, type StagedImage } from '~/components/ImagePreviewModal';
import LinkifiedText from '~/components/LinkifiedText';
import { MessageReactions } from '~/components/MessageReactions';
import { ReactionPicker } from '~/components/ReactionPicker';
import { ComposerReplyBar, QuotedReply } from '~/components/ReplyPreview';
import RenderAttachment from '~/components/RenderAttachment';
import { useAuth } from '~/context/AuthContext';
import { useSocket } from '~/context/SocketContext';
import { useConversation } from '~/hooks/useConversation';
import { fileUrl } from '~/lib/api';
import type { ChatSummary, Message, ReplySnapshot } from '~/types';
import { fileFormat } from '~/utils/files';
import { formatClock } from '~/utils/format';

const MAX_STAGED = 5;
const EDIT_WINDOW_MS = 15 * 60 * 1000;
const DELETE_EVERYONE_WINDOW_MS = 60 * 60 * 1000;
const personPic = '/assets/person.jpg';

const toReplySnapshot = (msg: Message): ReplySnapshot => ({
	_id: msg._id,
	sender: msg.sender,
	content: msg.content,
	hasAttachments: (msg.attachments?.length || 0) > 0,
	attachmentKind: msg.attachments?.[0]?.kind || null,
	deleted: !!msg.deletedForEveryone,
});

/** One open chat: header, messages, typing bar, and the message box with attachments and voice notes */
export const ConversationView = ({ chat }: { chat: ChatSummary }) => {
	const navigate = useNavigate();
	const { user } = useAuth();
	const { onlineUsers } = useSocket();
	const {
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
	} = useConversation(chat._id);
	const bottomRef = useRef<HTMLDivElement>(null);
	const stickToBottom = useRef(true);
	const prevLastIdRef = useRef<string | undefined>(undefined);
	const preserveScrollRef = useRef<{ prevHeight: number; prevTop: number } | null>(null);
	const messageInputRef = useRef<HTMLTextAreaElement>(null);
	const attachMenuRef = useRef<HTMLDivElement>(null);
	const messageMenuRef = useRef<HTMLDivElement>(null);
	const [newMessage, setNewMessage] = useState('');
	const [pickerMessageId, setPickerMessageId] = useState<string | null>(null);
	const [menuMessageId, setMenuMessageId] = useState<string | null>(null);
	const [attachMenuOpen, setAttachMenuOpen] = useState(false);
	const [replyingTo, setReplyingTo] = useState<ReplySnapshot | null>(null);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editDraft, setEditDraft] = useState('');
	const [savingEdit, setSavingEdit] = useState(false);
	const [deleteTarget, setDeleteTarget] = useState<Message | null>(null);
	const [highlightedId, setHighlightedId] = useState<string | null>(null);
	const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const touchOriginRef = useRef<{ x: number; y: number } | null>(null);

	// ---- In-chat search (B5) ----
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState('');
	const [searching, setSearching] = useState(false);
	const [searchResults, setSearchResults] = useState<Message[]>([]);
	const [searchTotal, setSearchTotal] = useState(0);
	const [searchPage, setSearchPage] = useState(1);
	const [searchHasMore, setSearchHasMore] = useState(false);
	const [searchIdx, setSearchIdx] = useState(0);

	const partner = chat.partner;
	const online = !!partner && (onlineUsers.has(partner._id) || !!partner.online);

	const clearLongPress = () => {
		if (longPressTimerRef.current) {
			clearTimeout(longPressTimerRef.current);
			longPressTimerRef.current = null;
		}
		touchOriginRef.current = null;
	};

	const flashHighlight = useCallback((id: string) => {
		setHighlightedId(id);
		if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
		highlightTimerRef.current = setTimeout(() => setHighlightedId(null), 2200);
	}, []);

	const scrollMessageIntoView = useCallback(
		(id: string) => {
			requestAnimationFrame(() => {
				const node = bottomRef.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
				if (node) {
					stickToBottom.current = false;
					node.scrollIntoView({ behavior: 'smooth', block: 'center' });
					flashHighlight(id);
				}
			});
		},
		[flashHighlight]
	);

	const handleJumpToMessage = useCallback(
		async (messageId: string) => {
			const ok = await jumpToMessage(messageId);
			if (ok) scrollMessageIntoView(messageId);
		},
		[jumpToMessage, scrollMessageIntoView]
	);

	useEffect(() => {
		setPickerMessageId(null);
		setMenuMessageId(null);
		setAttachMenuOpen(false);
		setReplyingTo(null);
		setEditingId(null);
		setDeleteTarget(null);
		setSearchOpen(false);
		setSearchQuery('');
		setSearchResults([]);
		setSearchTotal(0);
		setHighlightedId(null);
		prevLastIdRef.current = undefined;
		return () => {
			clearLongPress();
			if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
		};
	}, [chat._id]);

	useEffect(() => {
		if (!menuMessageId && !attachMenuOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target as Node;
			if (menuMessageId && messageMenuRef.current && !messageMenuRef.current.contains(target)) {
				setMenuMessageId(null);
			}
			if (attachMenuOpen && attachMenuRef.current && !attachMenuRef.current.contains(target)) {
				setAttachMenuOpen(false);
			}
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				setMenuMessageId(null);
				setAttachMenuOpen(false);
			}
		};
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKeyDown);
		};
	}, [menuMessageId, attachMenuOpen]);

	useEffect(() => {
		if (!searchOpen) return;
		const q = searchQuery.trim();
		if (!q) {
			setSearchResults([]);
			setSearchTotal(0);
			setSearchPage(1);
			setSearchHasMore(false);
			setSearchIdx(0);
			return;
		}
		let cancelled = false;
		const timer = setTimeout(async () => {
			setSearching(true);
			try {
				const res = await search(q, 1);
				if (cancelled) return;
				setSearchResults(res.results);
				setSearchTotal(res.total);
				setSearchPage(res.page);
				setSearchHasMore(res.hasMore);
				setSearchIdx(0);
				if (res.results[0]) await handleJumpToMessage(res.results[0]._id);
			} catch {
				/* search error toasted if needed */
			} finally {
				if (!cancelled) setSearching(false);
			}
		}, 250);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [searchOpen, searchQuery, search, handleJumpToMessage]);

	const stepSearchPrev = async () => {
		if (!searchResults.length) return;
		const nextIdx = searchIdx + 1;
		if (nextIdx < searchResults.length) {
			setSearchIdx(nextIdx);
			await handleJumpToMessage(searchResults[nextIdx]._id);
			return;
		}
		if (searchHasMore) {
			setSearching(true);
			try {
				const res = await search(searchQuery.trim(), searchPage + 1);
				const merged = [...searchResults, ...res.results];
				setSearchResults(merged);
				setSearchPage(res.page);
				setSearchHasMore(res.hasMore);
				if (merged[nextIdx]) {
					setSearchIdx(nextIdx);
					await handleJumpToMessage(merged[nextIdx]._id);
				}
			} finally {
				setSearching(false);
			}
		}
	};

	const stepSearchNext = async () => {
		if (searchIdx <= 0) return;
		const nextIdx = searchIdx - 1;
		setSearchIdx(nextIdx);
		if (searchResults[nextIdx]) await handleJumpToMessage(searchResults[nextIdx]._id);
	};

	const handleLoadOlder = async () => {
		const el = bottomRef.current;
		if (el) preserveScrollRef.current = { prevHeight: el.scrollHeight, prevTop: el.scrollTop };
		await loadOlder();
	};

	// Preserve scroll when prepending older messages; otherwise follow new messages at bottom
	useLayoutEffect(() => {
		const el = bottomRef.current;
		if (!el) return;
		if (preserveScrollRef.current) {
			const { prevHeight, prevTop } = preserveScrollRef.current;
			preserveScrollRef.current = null;
			el.scrollTop = prevTop + (el.scrollHeight - prevHeight);
			return;
		}
		const last = messages[messages.length - 1];
		const lastAddedByMe = last?._id !== prevLastIdRef.current && last?.sender === user?._id;
		prevLastIdRef.current = last?._id;
		if (stickToBottom.current || lastAddedByMe) el.scrollTop = el.scrollHeight;
	}, [messages, uploads, partnerTyping, loading, user?._id]);

	// ---- Voice notes ----
	// Recorded in the browser's own format (WebM in Chrome, MP4 in Safari) and named so, so it plays everywhere.
	const [recording, setRecording] = useState(false);
	const [recordingPaused, setRecordingPaused] = useState(false);
	const [recordingSeconds, setRecordingSeconds] = useState(0);
	const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(null);
	const [audioUrl, setAudioUrl] = useState<string | null>(null);
	const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
	const [isOpen, setIsOpen] = useState(false);
	const recordingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const recordedChunksRef = useRef<Blob[]>([]);
	const sendWhenStoppedRef = useRef(false);
	const mediaStreamRef = useRef<MediaStream | null>(null);
	const onOpen = () => setIsOpen(true);
	const onClose = () => setIsOpen(false);

	const releaseMicrophone = () => {
		mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
		mediaStreamRef.current = null;
	};

	const startRecording = async () => {
		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			mediaStreamRef.current = stream;
			const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
			const mimeType = preferred.find((type) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(type));
			const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
			recordedChunksRef.current = [];
			sendWhenStoppedRef.current = false;
			recorder.ondataavailable = (e) => {
				if (e.data && e.data.size > 0) recordedChunksRef.current.push(e.data);
			};
			recorder.onstop = () => {
				releaseMicrophone();
				const type = (recorder.mimeType || 'audio/webm').split(';')[0];
				const blob = new Blob(recordedChunksRef.current, { type });
				recordedChunksRef.current = [];
				if (blob.size === 0) return;
				if (sendWhenStoppedRef.current) {
					sendWhenStoppedRef.current = false;
					sendFiles(blob, 'audio');
					return;
				}
				setAudioBlob(blob);
				setAudioUrl(URL.createObjectURL(blob));
				onOpen();
			};
			setMediaRecorder(recorder);
			recorder.start();
			setRecording(true);
			setRecordingSeconds(0);
			recordingIntervalRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
		} catch (error) {
			console.error('Error accessing microphone:', error);
			releaseMicrophone();
			setRecording(false);
			toast.error('Error accessing microphone');
		}
	};

	const startRecordingTimer = () => {
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
		recordingIntervalRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
	};

	const togglePauseRecording = () => {
		if (!mediaRecorder) return;
		if (mediaRecorder.state === 'recording') {
			mediaRecorder.pause();
			if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
			setRecordingPaused(true);
		} else if (mediaRecorder.state === 'paused') {
			mediaRecorder.resume();
			startRecordingTimer();
			setRecordingPaused(false);
		}
	};

	// Stops recording. send: send it straight away (the Send button while recording), else show the preview
	const stopRecording = (sendNow = false) => {
		setRecordingPaused(false);
		sendWhenStoppedRef.current = sendNow;
		if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
		else releaseMicrophone();
		setRecording(false);
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
	};

	// Discard the recording (while recording, or from the preview)
	const cancelRecording = () => {
		recordedChunksRef.current = [];
		sendWhenStoppedRef.current = false;
		if (mediaRecorder && mediaRecorder.state !== 'inactive') {
			mediaRecorder.onstop = () => releaseMicrophone();
			mediaRecorder.stop();
		} else {
			releaseMicrophone();
		}
		setAudioUrl(null);
		setAudioBlob(null);
		setRecording(false);
		setRecordingPaused(false);
		setRecordingSeconds(0);
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
		onClose();
	};

	const sendAudioMessage = () => {
		if (!audioBlob) return;
		onClose();
		sendFiles(audioBlob, 'audio');
		setAudioUrl(null);
	};

	// Stop the microphone if the page closes mid-recording
	useEffect(() => () => releaseMicrophone(), []);

	// ---- Files & Image preview modal (B6) ----
	const [stagedFiles, setStagedFiles] = useState<{ id: string; file: File; preview: string | null }[]>([]);
	const [stagedImages, setStagedImages] = useState<StagedImage[]>([]);
	const [imageModalOpen, setImageModalOpen] = useState(false);
	const [imageCaption, setImageCaption] = useState('');

	const stageImagesForPreview = (files: File[]) => {
		const room = Math.max(0, MAX_STAGED - stagedImages.length);
		if (files.length > room) toast.info(`You can send up to ${MAX_STAGED} photos at a time.`);
		const added: StagedImage[] = files.slice(0, room).map((file) => ({
			id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
			file,
			preview: URL.createObjectURL(file),
		}));
		if (!added.length) return;
		setStagedImages((prev) => [...prev, ...added]);
		if (!imageModalOpen && !imageCaption && newMessage.trim()) {
			setImageCaption(newMessage);
		}
		setImageModalOpen(true);
	};

	const removeStagedImage = (id: string) => {
		const gone = stagedImages.find((img) => img.id === id);
		if (gone) URL.revokeObjectURL(gone.preview);
		const next = stagedImages.filter((img) => img.id !== id);
		setStagedImages(next);
		if (next.length === 0) {
			setImageModalOpen(false);
			setImageCaption('');
		}
	};

	const closeImageModal = () => {
		stagedImages.forEach((img) => URL.revokeObjectURL(img.preview));
		setStagedImages([]);
		setImageCaption('');
		setImageModalOpen(false);
	};

	const sendStagedImages = () => {
		if (!stagedImages.length) return;
		const files = stagedImages.map((img) => img.file);
		const caption = imageCaption.trim();
		const activeReply = replyingTo;
		if (caption && caption === newMessage.trim()) setNewMessage('');
		closeImageModal();
		setReplyingTo(null);
		sendFiles(files, 'Images', caption, activeReply);
	};

	const fileChangeHandler = (e: React.ChangeEvent<HTMLInputElement>, key: string) => {
		const files = e.target?.files ? Array.from(e.target.files) : [];
		e.target.value = '';
		if (!files.length) return;
		if (key === 'Images') {
			stageImagesForPreview(files);
			return;
		}
		const activeReply = replyingTo;
		setReplyingTo(null);
		sendFiles(files, key, '', activeReply);
	};

	const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
		const files = Array.from(e.clipboardData?.files || []);
		if (files.length === 0) return;
		e.preventDefault();
		const images = files.filter((f) => f.type.startsWith('image/'));
		const others = files.filter((f) => !f.type.startsWith('image/'));
		if (images.length) stageImagesForPreview(images);
		if (others.length) {
			const room = Math.max(0, MAX_STAGED - stagedFiles.length);
			if (others.length > room) toast.info(`You can send up to ${MAX_STAGED} files at a time.`);
			const added = others.slice(0, room).map((file) => ({
				id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
				file,
				preview: null,
			}));
			if (added.length) setStagedFiles((prev) => [...prev, ...added]);
		}
		messageInputRef.current?.focus();
	};

	const removeStagedFile = (id: string) => {
		const gone = stagedFiles.find((f) => f.id === id);
		if (gone?.preview) URL.revokeObjectURL(gone.preview);
		setStagedFiles((prev) => prev.filter((f) => f.id !== id));
	};

	const sendStagedFiles = () => {
		if (stagedFiles.length === 0) return;
		const files = stagedFiles.map((f) => f.file);
		stagedFiles.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
		setStagedFiles([]);
		const activeReply = replyingTo;
		setReplyingTo(null);
		const videos = files.filter((f) => f.type.startsWith('video/'));
		const others = files.filter((f) => !f.type.startsWith('video/'));
		if (videos.length) sendFiles(videos, 'Videos', '', activeReply);
		if (others.length) sendFiles(others, 'Files', '', activeReply);
	};

	const handleEnterSend = () => {
		sendStagedFiles();
		if (newMessage.trim()) {
			send(newMessage, replyingTo);
			setNewMessage('');
			setReplyingTo(null);
			messageInputRef.current?.focus();
		}
	};

	const startReply = (msg: Message) => {
		if (msg.deletedForEveryone || msg.status === 'sending' || msg.status === 'failed') return;
		setReplyingTo(toReplySnapshot(msg));
		setPickerMessageId(null);
		messageInputRef.current?.focus();
	};

	const startEdit = (msg: Message) => {
		setEditingId(msg._id);
		setEditDraft(msg.content);
		setPickerMessageId(null);
	};

	const saveEdit = async () => {
		if (!editingId || savingEdit) return;
		setSavingEdit(true);
		const ok = await edit(editingId, editDraft);
		setSavingEdit(false);
		if (ok) {
			setEditingId(null);
			setEditDraft('');
		}
	};

	return (
		<div className='flex h-[100dvh] min-h-0 w-full flex-col overflow-hidden bg-gray-50 md:h-full'>
			{/* Header */}
			<div className='sticky top-0 z-20 flex flex-shrink-0 items-center justify-between border-b bg-white px-4 py-3 shadow-sm'>
				<div className='flex min-w-0 flex-1 items-center gap-3'>
					<Button variant='ghost' size='icon' className='-ml-2 text-gray-600 md:hidden' aria-label='Back to chats' onClick={() => navigate('/chats')}>
						<MdArrowBack size={24} />
					</Button>
					<div className='flex min-w-0 flex-1 items-center gap-3 text-left'>
						<img
							className='h-10 w-10 flex-shrink-0 rounded-full object-cover'
							src={partner?.avatarUrl ? fileUrl(partner.avatarUrl) : personPic}
							onError={(e) => {
								e.currentTarget.src = personPic;
							}}
							alt='profile'
						/>
						<div className='flex min-w-0 flex-1 flex-col'>
							<span className='truncate font-semibold text-gray-900'>{partner?.name || 'Deleted user'}</span>
							<span className='h-4 text-xs text-gray-500'>{partnerTyping ? <span className='font-medium text-green-600'>typing…</span> : online ? 'Online' : ''}</span>
						</div>
					</div>
				</div>
				<Button
					variant='ghost'
					size='icon'
					type='button'
					aria-label='Search messages'
					title='Search in chat'
					onClick={() => setSearchOpen((v) => !v)}
					className={`text-gray-600 hover:bg-purple-50 hover:text-[#641368] ${searchOpen ? 'bg-purple-50 text-[#641368]' : ''}`}
				>
					<Search className='h-5 w-5' />
				</Button>
			</div>

			{searchOpen && (
				<ChatSearchBar
					query={searchQuery}
					onQueryChange={setSearchQuery}
					searching={searching}
					total={searchTotal}
					activeIndex={searchIdx}
					hasResults={searchResults.length > 0}
					onPrev={stepSearchPrev}
					onNext={stepSearchNext}
					onClose={() => {
						setSearchOpen(false);
						setSearchQuery('');
						setSearchResults([]);
						setSearchTotal(0);
					}}
				/>
			)}

			<div
				className='min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden bg-gray-50 p-4'
				ref={bottomRef}
				onScroll={(e) => {
					const el = e.currentTarget;
					stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
				}}
				style={{ scrollbarWidth: 'thin', scrollbarColor: '#641368 #f3e8ff' }}
			>
				<style
					dangerouslySetInnerHTML={{
						__html: `
            div::-webkit-scrollbar {
                width: 6px;
            }
            div::-webkit-scrollbar-track {
                background: #f3e8ff;
            }
            div::-webkit-scrollbar-thumb {
                background: #641368;
                border-radius: 10px;
            }
            div::-webkit-scrollbar-thumb:hover {
                background: #7a1a7e;
            }
          `,
					}}
				/>
				{!loading ? (
					<>
						{hasMore && (
							<div className='flex justify-center pb-1'>
								<button
									type='button'
									onClick={handleLoadOlder}
									disabled={loadingOlder}
									className='flex items-center gap-1.5 rounded-full border border-purple-200 bg-white px-3.5 py-1 text-xs font-medium text-[#641368] shadow-sm hover:bg-purple-50 disabled:opacity-60'
								>
									{loadingOlder && <LoaderCircle className='h-3.5 w-3.5 animate-spin' />}
									{loadingOlder ? 'Loading older…' : 'Load older messages'}
								</button>
							</div>
						)}
						{error && <p className='mx-auto w-fit rounded-lg bg-white px-4 py-2 text-sm text-red-600 shadow-sm'>{error}</p>}
						{!error && messages.length === 0 && uploads.length === 0 && (
							<div className='flex justify-center'>
								<p className='rounded-lg bg-white px-4 py-2 text-sm text-gray-500 shadow-sm'>No messages yet. Say hello 👋</p>
							</div>
						)}
						{messages.map((msg, msgIndex, list) => {
							const isUserMessage = msg.sender === user?._id;
							const prevMsg = msgIndex > 0 ? list[msgIndex - 1] : null;
							const continuesGroup = !!prevMsg && (prevMsg.sender === user?._id) === isUserMessage;
							const showTail = !continuesGroup;
							const isDeleted = !!msg.deletedForEveryone;
							const isSent = msg.status !== 'sending' && msg.status !== 'failed';
							const canReact = isSent && !isDeleted;
							const ageMs = Date.now() - new Date(msg.createdAt).getTime();
							const canEdit = isUserMessage && canReact && !!msg.content && ageMs <= EDIT_WINDOW_MS;
							const pickerOpen = pickerMessageId === msg._id;
							const menuOpen = menuMessageId === msg._id;
							const myReaction = msg.reactions?.find((r) => r.user === user?._id)?.emoji ?? null;
							const activeSearchId = searchOpen && searchResults[searchIdx]?._id === msg._id;
							const isHighlighted = highlightedId === msg._id || activeSearchId;
							const menuPlacement = msgIndex >= list.length - 2 && list.length > 2 ? 'bottom-full mb-1.5' : 'top-full mt-1.5';
							return (
								<div
									data-message-id={msg._id}
									className={`group flex flex-col ${isUserMessage ? 'items-end' : 'items-start'} ${continuesGroup ? '!mt-1' : ''}`}
									key={msg._id}
								>
									<div className={`flex max-w-[85%] items-center gap-1 lg:max-w-2xl ${isUserMessage ? 'flex-row' : 'flex-row-reverse'}`}>
										{isSent && (
											<div
												className={`flex shrink-0 items-center gap-1 transition-opacity ${
													pickerOpen || menuOpen ? 'opacity-100' : 'opacity-65 group-hover:opacity-100 group-focus-within:opacity-100'
												}`}
											>
												{canReact && (
													<button
														type='button'
														aria-label='Add reaction'
														title='React to message'
														onPointerDown={(e) => e.stopPropagation()}
														onClick={() => {
															setMenuMessageId(null);
															setPickerMessageId((cur) => (cur === msg._id ? null : msg._id));
														}}
														className={`flex h-7 w-7 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 shadow-sm hover:border-purple-200 hover:bg-purple-50 hover:text-[#641368] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#641368] ${
															pickerOpen ? 'border-purple-300 bg-purple-50 text-[#641368]' : ''
														}`}
													>
														<SmilePlus className='h-4 w-4' />
													</button>
												)}
												<button
													type='button'
													aria-label='Message actions'
													aria-expanded={menuOpen}
													title='Message actions'
													onPointerDown={(e) => e.stopPropagation()}
													onClick={() => {
														setPickerMessageId(null);
														setMenuMessageId((cur) => (cur === msg._id ? null : msg._id));
													}}
													className={`flex h-7 w-7 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 shadow-sm hover:border-purple-200 hover:bg-purple-50 hover:text-[#641368] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#641368] ${
														menuOpen ? 'border-purple-300 bg-purple-50 text-[#641368]' : ''
													}`}
												>
													<MoreVertical className='h-4 w-4' />
												</button>
											</div>
										)}
										<div
											onTouchStart={(e) => {
												if (!canReact || e.touches.length !== 1) return;
												const touch = e.touches[0];
												touchOriginRef.current = { x: touch.clientX, y: touch.clientY };
												longPressTimerRef.current = setTimeout(() => {
													setPickerMessageId(msg._id);
													touchOriginRef.current = null;
												}, 420);
											}}
											onTouchMove={(e) => {
												if (!touchOriginRef.current || e.touches.length !== 1) return;
												const touch = e.touches[0];
												const dx = touch.clientX - touchOriginRef.current.x;
												const dy = touch.clientY - touchOriginRef.current.y;
												if (dx > 50 && Math.abs(dy) < 30) {
													clearLongPress();
													startReply(msg);
													return;
												}
												if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
													clearLongPress();
												}
											}}
											onTouchEnd={clearLongPress}
											onTouchCancel={clearLongPress}
											className={`relative min-w-0 rounded-xl border px-4 py-3 shadow-sm transition-shadow ${
												isUserMessage ? 'border-[#FFE1FE] bg-[#FFE1FE] text-black' : 'border-gray-200 bg-white text-gray-900'
											} ${showTail ? (isUserMessage ? 'rounded-tr-none' : 'rounded-tl-none') : ''} ${
												isHighlighted ? 'ring-2 ring-[#641368]/70 ring-offset-1' : ''
											}`}
										>
											{pickerOpen && (
												<ReactionPicker
													activeEmoji={myReaction}
													align={isUserMessage ? 'right' : 'left'}
													placement={msgIndex < 2 ? 'bottom' : 'top'}
													onSelect={(emoji) => react(msg._id, emoji)}
													onClose={() => setPickerMessageId(null)}
												/>
											)}
											{menuOpen && (
												<div
													ref={messageMenuRef}
													role='menu'
													aria-label='Message options'
													className={`absolute z-40 min-w-[152px] rounded-xl border border-gray-200 bg-white p-1.5 text-gray-800 shadow-xl ${menuPlacement} ${
														isUserMessage ? 'right-0' : 'left-0'
													}`}
												>
													{!isDeleted && (
														<button
															type='button'
															role='menuitem'
															onClick={() => {
																setMenuMessageId(null);
																startReply(msg);
															}}
															className='flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-gray-800 hover:bg-purple-50 hover:text-[#641368]'
														>
															<Reply className='h-4 w-4 shrink-0 text-[#641368]' />
															Reply
														</button>
													)}
													{canEdit && (
														<button
															type='button'
															role='menuitem'
															onClick={() => {
																setMenuMessageId(null);
																startEdit(msg);
															}}
															className='flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-gray-800 hover:bg-purple-50 hover:text-[#641368]'
														>
															<Pencil className='h-4 w-4 shrink-0 text-[#641368]' />
															Edit
														</button>
													)}
													<button
														type='button'
														role='menuitem'
														onClick={() => {
															setMenuMessageId(null);
															setDeleteTarget(msg);
														}}
														className='flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-red-600 hover:bg-red-50 hover:text-red-700'
													>
														<Trash2 className='h-4 w-4 shrink-0' />
														Delete
													</button>
												</div>
											)}
											{/* Pointed tail at the top corner on the sender's side: 8 px stick out into the list's padding and 2 px lie over the bubble's border */}
											{showTail &&
												(isUserMessage ? (
													<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, right: -9 }}>
														<path d='M0 0 H10 L2 12 H0 Z' fill='#FFE1FE' />
													</svg>
												) : (
													<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, left: -9 }}>
														<path d='M10 0 H0 L8 12 H10 Z' fill='#FFFFFF' />
														{/* the bubble's grey border, continued around the tail */}
														<path d='M10 0.5 H0.9 L8.5 12' fill='none' stroke='#E5E7EB' strokeWidth='1' />
													</svg>
												))}
											{isDeleted ? (
												<p className='flex items-center gap-1.5 text-sm italic text-gray-500'>
													<Ban className='h-4 w-4 shrink-0' />
													<span>This message was deleted</span>
												</p>
											) : (
												<>
													{msg.replyTo && (
														<QuotedReply
															reply={msg.replyTo}
															me={user?._id ?? ''}
															partnerName={partner?.name || 'User'}
															isUserMessage={isUserMessage}
															onJump={handleJumpToMessage}
														/>
													)}
													{msg.attachments?.map((attachment, index) => (
														<div className='mb-2 max-w-[100%]' key={index}>
															<RenderAttachment file={fileFormat(attachment.url, attachment.kind)} url={fileUrl(attachment.url)} name={attachment.name} />
														</div>
													))}
													{editingId === msg._id ? (
														<div className='min-w-[200px] space-y-2'>
															<textarea
																autoFocus
																rows={2}
																value={editDraft}
																onChange={(e) => setEditDraft(e.target.value)}
																onKeyDown={(e) => {
																	if (e.key === 'Escape') {
																		setEditingId(null);
																		setEditDraft('');
																	} else if (e.key === 'Enter' && !e.shiftKey) {
																		e.preventDefault();
																		saveEdit();
																	}
																}}
																maxLength={4000}
																aria-label='Edit message'
																className='w-full resize-none rounded-lg border border-purple-300 bg-white px-2.5 py-1.5 text-sm text-gray-900 outline-none focus:ring-2 focus:ring-purple-200'
															/>
															<div className='flex justify-end gap-1.5'>
																<Button
																	type='button'
																	variant='ghost'
																	size='sm'
																	onClick={() => {
																		setEditingId(null);
																		setEditDraft('');
																	}}
																	className='h-7 px-2.5 text-xs'
																>
																	Cancel
																</Button>
																<Button
																	type='button'
																	size='sm'
																	disabled={savingEdit || !editDraft.trim()}
																	onClick={saveEdit}
																	className='h-7 bg-[#641368] px-3 text-xs text-white hover:bg-[#7a1a7e]'
																>
																	{savingEdit ? 'Saving…' : 'Save'}
																</Button>
															</div>
														</div>
													) : (
														msg.content && (
															<LinkifiedText
																className='whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere] sm:text-base'
																text={msg.content.trim()}
																highlight={searchOpen ? searchQuery : undefined}
															/>
														)
													)}
												</>
											)}
											<p className={`mt-1 flex items-center justify-end gap-1 text-right text-[10px] ${isUserMessage ? 'text-black/60' : 'text-gray-400'}`}>
												{msg.editedAt && !isDeleted && (
													<span className='italic' title={`Edited at ${formatClock(msg.editedAt)}`}>
														edited
													</span>
												)}
												<span>{formatClock(msg.createdAt)}</span>
												{isUserMessage && !isDeleted && (
													<span>
														{msg.status === 'sending' && <Clock className='inline h-3 w-3 text-gray-500' />}
														{msg.status === 'failed' && (
															<button type='button' onClick={() => retry(msg._id)} className='font-medium text-red-600 underline'>
																Not sent, tap to retry
															</button>
														)}
														{(!msg.status || msg.status === 'sent') && <Check className='inline h-3 w-3 text-gray-500' />}
														{msg.status === 'delivered' && <CheckCheck className='inline h-3.5 w-3.5 text-gray-500' />}
														{msg.status === 'read' && <CheckCheck className='inline h-3.5 w-3.5 text-sky-500' />}
													</span>
												)}
											</p>
										</div>
									</div>
									{!isDeleted && (
										<MessageReactions
											reactions={msg.reactions}
											me={user?._id ?? ''}
											partnerName={partner?.name || 'User'}
											align={isUserMessage ? 'right' : 'left'}
											onToggle={(emoji) => react(msg._id, emoji)}
										/>
									)}
								</div>
							);
						})}
						{uploads.map((u) => (
							<div className='flex justify-end' key={u.id}>
								<div className='flex items-center gap-2 rounded-xl border border-[#FFE1FE] bg-[#FFE1FE]/70 px-4 py-3 text-sm text-gray-700 shadow-sm'>
									<LoaderCircle className='h-4 w-4 animate-spin text-[#641368]' />
									<span>Sending {u.label}…</span>
								</div>
							</div>
						))}
					</>
				) : (
					<div className='flex flex-col items-center space-y-4'>
						{Array.from({ length: 4 }).map((_, index) => (
							<div key={index} className={`flex w-full ${index % 2 === 0 ? 'justify-end' : 'justify-start'}`}>
								<Skeleton className={`h-16 w-[70%] rounded-xl ${index % 2 === 0 ? 'bg-orange-100' : 'bg-gray-100'}`} />
							</div>
						))}
					</div>
				)}
			</div>

			{/* Typing indicator bar, just above the input */}
			{partnerTyping && (
				<div className='bg-transparent px-3 py-1.5 sm:px-4'>
					<div className='flex w-full items-center justify-start'>
						<div className='flex items-center gap-2 rounded-full border border-purple-200 bg-white/90 px-3.5 py-1.5 shadow-sm backdrop-blur-sm'>
							<span className='text-xs font-medium text-purple-700'>{partner?.name || 'User'} is typing</span>
							<div className='flex items-center gap-1'>
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '0ms' }} />
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '150ms' }} />
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '300ms' }} />
							</div>
						</div>
					</div>
				</div>
			)}

			{/* Message Input */}
			<div className='sticky bottom-0 z-10 border-t border-purple-100/80 bg-white/95 px-2 pt-2 backdrop-blur sm:px-4' style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
				<input id='chat-attach-image' type='file' multiple accept='image/png,image/jpeg,image/jpg,image/gif,image/webp,image/avif' className='hidden' onChange={(e) => fileChangeHandler(e, 'Images')} />
				<input id='chat-attach-file' type='file' multiple accept='.pdf,.doc,.docx,.txt,.zip,.xls,.xlsx' className='hidden' onChange={(e) => fileChangeHandler(e, 'Files')} />
				<input id='chat-attach-video' type='file' multiple accept='video/*' className='hidden' onChange={(e) => fileChangeHandler(e, 'Videos')} />
				{replyingTo && (
					<ComposerReplyBar
						reply={replyingTo}
						me={user?._id ?? ''}
						partnerName={partner?.name || 'User'}
						onCancel={() => setReplyingTo(null)}
					/>
				)}
				{stagedFiles.length > 0 && (
					<div className='mb-2 flex gap-2 overflow-x-auto px-1 pb-1'>
						{stagedFiles.map(({ id, file, preview }) => (
							<div key={id} className='relative flex h-20 w-20 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border border-purple-100 bg-purple-50'>
								{preview ? (
									<img src={preview} alt={file.name || 'Pasted image'} className='h-full w-full object-cover' />
								) : (
									<span className='line-clamp-3 break-all px-1.5 text-center text-[10px] text-gray-700'>{file.name || 'File'}</span>
								)}
								<button type='button' aria-label='Remove' onClick={() => removeStagedFile(id)} className='absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-xs text-white hover:bg-black/80'>
									×
								</button>
							</div>
						))}
					</div>
				)}
				<ChatComposer
					textareaRef={messageInputRef}
					placeholder='Type a message'
					disabled={!partner}
					value={newMessage}
					onChange={(e) => {
						setNewMessage(e.target.value);
						if (e.target.value.trim()) notifyTyping();
					}}
					onSend={handleEnterSend}
					onPaste={handlePaste}
					leading={
						<>
							<div ref={attachMenuRef} className='relative flex items-center'>
								<Button
									variant='ghost'
									size='icon'
									type='button'
									aria-label='Attach a file'
									aria-expanded={attachMenuOpen}
									title='Attach a file'
									onClick={() => setAttachMenuOpen((v) => !v)}
									className={`${composerIconClass} ${attachMenuOpen ? 'bg-purple-50 text-[#641368]' : ''}`}
								>
									<MdAttachFile />
								</Button>
								{attachMenuOpen && (
									<div
										role='menu'
										aria-label='Attachment types'
										className='absolute bottom-full left-0 z-40 mb-2 w-44 rounded-xl border border-gray-200 bg-white p-1.5 shadow-xl'
									>
										<label
											htmlFor='chat-attach-image'
											role='menuitem'
											onClick={() => requestAnimationFrame(() => setAttachMenuOpen(false))}
											className='flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-800 hover:bg-purple-50 hover:text-purple-800'
										>
											<MdImage size={18} className='text-purple-600' />
											Photo
										</label>
										<label
											htmlFor='chat-attach-video'
											role='menuitem'
											onClick={() => requestAnimationFrame(() => setAttachMenuOpen(false))}
											className='flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-800 hover:bg-purple-50 hover:text-purple-800'
										>
											<MdVideocam size={18} className='text-purple-600' />
											Video
										</label>
										<label
											htmlFor='chat-attach-file'
											role='menuitem'
											onClick={() => requestAnimationFrame(() => setAttachMenuOpen(false))}
											className='flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-800 hover:bg-purple-50 hover:text-purple-800'
										>
											<MdFileCopy size={18} className='text-purple-600' />
											Document
										</label>
									</div>
								)}
							</div>
							{recording && (
								<>
									<Button variant='ghost' size='icon' type='button' aria-label='Discard recording' title='Discard recording' onClick={cancelRecording} className={`${composerIconClass} text-red-500 hover:text-red-600`}>
										<MdDelete />
									</Button>
									<span className='ml-1 flex shrink-0 items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-red-600'>
										<span className={`h-1.5 w-1.5 rounded-full bg-red-500 ${recordingPaused ? '' : 'animate-pulse'}`} />
										{Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')}
									</span>
									<Button variant='ghost' size='icon' type='button' aria-label={recordingPaused ? 'Resume recording' : 'Pause recording'} title={recordingPaused ? 'Resume recording' : 'Pause recording'} onClick={togglePauseRecording} className={`${composerIconClass} text-red-500 hover:text-red-600`}>
										{recordingPaused ? <MdMic /> : <MdPause />}
									</Button>
								</>
							)}
						</>
					}
					action={
						recording ? (
							<Button type='button' aria-label='Send voice message' title='Send voice message' onClick={() => stopRecording(true)} className={composerActionClass}>
								<MdSend className='ml-0.5' />
							</Button>
						) : newMessage.trim() || stagedFiles.length > 0 ? (
							<Button type='button' aria-label='Send message' title='Send message' onClick={handleEnterSend} className={composerActionClass}>
								<MdSend className='ml-0.5' />
							</Button>
						) : (
							<Button type='button' aria-label='Record voice message' title='Record voice message' onClick={startRecording} className={`${composerActionClass} sm:bg-transparent sm:text-gray-500 sm:shadow-none sm:hover:bg-gray-100 sm:hover:text-purple-700 sm:[&_svg]:size-[22px]`}>
								<MdMic />
							</Button>
						)
					}
				/>
			</div>

			{/* Voice Message Preview Modal */}
			<Dialog open={isOpen}>
				<DialogContent>
					<DialogTitle>Preview Voice Message</DialogTitle>
					<DialogClose />
					{audioUrl && <RenderAttachment file='audio' url={audioUrl} />}
					<div className='mt-4 flex justify-end'>
						<Button className='mr-3' onClick={cancelRecording}>
							Cancel
						</Button>
						<Button onClick={sendAudioMessage}>Send Voice Message</Button>
					</div>
				</DialogContent>
			</Dialog>

			{/* Image Preview Modal (B6) */}
			<ImagePreviewModal
				open={imageModalOpen}
				images={stagedImages}
				maxImages={MAX_STAGED}
				caption={imageCaption}
				onCaptionChange={setImageCaption}
				onAddFiles={stageImagesForPreview}
				onRemove={removeStagedImage}
				onClose={closeImageModal}
				onSend={sendStagedImages}
			/>

			{/* Delete Message Dialog (B3) */}
			<Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
				<DialogContent className='max-w-sm'>
					<DialogTitle>Delete message?</DialogTitle>
					<p className='text-sm text-gray-500'>Choose who this message should be removed for.</p>
					<div className='mt-2 flex flex-col gap-2'>
						{deleteTarget &&
							deleteTarget.sender === user?._id &&
							!deleteTarget.deletedForEveryone &&
							Date.now() - new Date(deleteTarget.createdAt).getTime() <= DELETE_EVERYONE_WINDOW_MS && (
								<Button
									type='button'
									variant='destructive'
									onClick={async () => {
										const target = deleteTarget;
										setDeleteTarget(null);
										await remove(target._id, 'everyone');
									}}
									className='w-full justify-center'
								>
									Delete for everyone
								</Button>
							)}
						<Button
							type='button'
							variant='outline'
							onClick={async () => {
								if (!deleteTarget) return;
								const target = deleteTarget;
								setDeleteTarget(null);
								await remove(target._id, 'me');
							}}
							className='w-full justify-center'
						>
							Delete for me
						</Button>
						<Button type='button' variant='ghost' onClick={() => setDeleteTarget(null)} className='w-full justify-center'>
							Cancel
						</Button>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
};
