import { Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
const MORE_REACTIONS = ['🔥', '🎉', '👏', '💯', '🙌', '😍', '🤔', '🥳', '🤯', '👀', '✨', '💪'] as const;

interface ReactionPickerProps {
	activeEmoji?: string | null;
	align: 'left' | 'right';
	placement: 'top' | 'bottom';
	onSelect: (emoji: string) => void;
	onClose: () => void;
}

/** Floating quick-reaction bar with an expandable emoji grid; closes on outside click or Escape. */
export const ReactionPicker = ({ activeEmoji, align, placement, onSelect, onClose }: ReactionPickerProps) => {
	const [expanded, setExpanded] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const onPointerDown = (e: PointerEvent) => {
			if (rootRef.current && !rootRef.current.contains(e.target as Node)) onClose();
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
		};
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKeyDown);
		};
	}, [onClose]);

	const positionClass = `${placement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} ${align === 'right' ? 'right-0' : 'left-0'}`;

	return (
		<div
			ref={rootRef}
			role='toolbar'
			aria-label='React to message'
			className={`absolute z-30 max-w-[calc(100vw-2rem)] rounded-2xl border border-purple-200/80 bg-white p-1.5 shadow-lg ${positionClass}`}
		>
			<div className='flex items-center gap-0.5'>
				{QUICK_REACTIONS.map((emoji) => {
					const selected = activeEmoji === emoji;
					return (
						<button
							key={emoji}
							type='button'
							aria-label={`React with ${emoji}`}
							aria-pressed={selected}
							onClick={() => {
								onSelect(emoji);
								onClose();
							}}
							className={`flex h-8 w-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-125 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#641368] ${
								selected ? 'bg-purple-100 ring-1 ring-[#641368]/40' : 'hover:bg-gray-100'
							}`}
						>
							{emoji}
						</button>
					);
				})}
				<button
					type='button'
					aria-label={expanded ? 'Show fewer emojis' : 'More emojis'}
					aria-expanded={expanded}
					onClick={() => setExpanded((v) => !v)}
					className={`flex h-8 w-8 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-100 hover:text-[#641368] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#641368] ${
						expanded ? 'bg-purple-50 text-[#641368]' : ''
					}`}
				>
					<Plus className={`h-4 w-4 transition-transform ${expanded ? 'rotate-45' : ''}`} />
				</button>
			</div>

			{expanded && (
				<div className='mt-1.5 grid grid-cols-6 gap-0.5 border-t border-gray-100 pt-1.5'>
					{MORE_REACTIONS.map((emoji) => {
						const selected = activeEmoji === emoji;
						return (
							<button
								key={emoji}
								type='button'
								aria-label={`React with ${emoji}`}
								aria-pressed={selected}
								onClick={() => {
									onSelect(emoji);
									onClose();
								}}
								className={`flex h-8 w-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-125 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#641368] ${
									selected ? 'bg-purple-100 ring-1 ring-[#641368]/40' : 'hover:bg-gray-100'
								}`}
							>
								{emoji}
							</button>
						);
					})}
				</div>
			)}
		</div>
	);
};
