import { Ban, FileText, Film, Image as ImageIcon, Mic, X } from 'lucide-react';
import type { ReplySnapshot } from '~/types';

const AttachmentIcon = ({ kind }: { kind?: ReplySnapshot['attachmentKind'] }) => {
	if (kind === 'image') return <ImageIcon className='h-3.5 w-3.5 shrink-0' />;
	if (kind === 'video') return <Film className='h-3.5 w-3.5 shrink-0' />;
	if (kind === 'audio') return <Mic className='h-3.5 w-3.5 shrink-0' />;
	return <FileText className='h-3.5 w-3.5 shrink-0' />;
};

const attachmentLabel = (kind?: ReplySnapshot['attachmentKind']) =>
	kind === 'image' ? 'Photo' : kind === 'video' ? 'Video' : kind === 'audio' ? 'Voice message' : 'Attachment';

/** Quoted reply block inside a message bubble; tapping scrolls to the original message. */
export const QuotedReply = ({
	reply,
	me,
	partnerName,
	isUserMessage,
	onJump,
}: {
	reply: ReplySnapshot;
	me: string;
	partnerName: string;
	isUserMessage: boolean;
	onJump: (messageId: string) => void;
}) => {
	const author = reply.sender === me ? 'You' : partnerName;
	return (
		<button
			type='button'
			onClick={() => !reply.deleted && onJump(reply._id)}
			className={`mb-2 flex w-full flex-col rounded-lg border-l-4 px-2.5 py-1.5 text-left text-xs transition-colors ${
				isUserMessage ? 'border-[#641368] bg-white/60 hover:bg-white/80' : 'border-purple-500 bg-purple-50/70 hover:bg-purple-50'
			} ${reply.deleted ? 'cursor-default' : 'cursor-pointer'}`}
		>
			{!reply.deleted && <span className='font-semibold text-[#641368]'>{author}</span>}
			{reply.deleted ? (
				<span className='flex items-center gap-1 italic text-gray-500'>
					<Ban className='h-3 w-3 shrink-0' />
					Message deleted
				</span>
			) : (
				<span className='flex items-center gap-1 truncate text-gray-600'>
					{reply.hasAttachments && <AttachmentIcon kind={reply.attachmentKind} />}
					<span className='truncate'>{reply.content || attachmentLabel(reply.attachmentKind)}</span>
				</span>
			)}
		</button>
	);
};

/** Active reply banner shown above the composer while drafting a reply. */
export const ComposerReplyBar = ({
	reply,
	me,
	partnerName,
	onCancel,
}: {
	reply: ReplySnapshot;
	me: string;
	partnerName: string;
	onCancel: () => void;
}) => {
	const author = reply.sender === me ? 'You' : partnerName;
	return (
		<div className='mb-2 flex items-center justify-between gap-2 rounded-xl border-l-4 border-[#641368] bg-purple-50/80 px-3 py-2 text-xs'>
			<div className='min-w-0 flex-1'>
				<p className='font-semibold text-[#641368]'>Replying to {author}</p>
				<p className='flex items-center gap-1 truncate text-gray-600'>
					{reply.hasAttachments && <AttachmentIcon kind={reply.attachmentKind} />}
					<span className='truncate'>{reply.content || attachmentLabel(reply.attachmentKind)}</span>
				</p>
			</div>
			<button
				type='button'
				aria-label='Cancel reply'
				onClick={onCancel}
				className='flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-gray-500 hover:bg-purple-100 hover:text-[#641368]'
			>
				<X className='h-4 w-4' />
			</button>
		</div>
	);
};
