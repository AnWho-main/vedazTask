import type { MessageReaction } from '~/types';

interface GroupedReaction {
	emoji: string;
	count: number;
	mine: boolean;
	names: string[];
}

interface MessageReactionsProps {
	reactions?: MessageReaction[];
	me: string;
	partnerName: string;
	align: 'left' | 'right';
	onToggle: (emoji: string) => void;
}

/** Groups per-user reactions by emoji and renders compact count pills under a message bubble. */
export const MessageReactions = ({ reactions, me, partnerName, align, onToggle }: MessageReactionsProps) => {
	if (!reactions?.length) return null;

	const grouped = new Map<string, GroupedReaction>();
	for (const r of reactions) {
		const isMine = r.user === me;
		const label = isMine ? 'You' : partnerName;
		const existing = grouped.get(r.emoji);
		if (existing) {
			existing.count += 1;
			existing.mine = existing.mine || isMine;
			existing.names.push(label);
		} else {
			grouped.set(r.emoji, { emoji: r.emoji, count: 1, mine: isMine, names: [label] });
		}
	}

	const items = [...grouped.values()];

	return (
		<div className={`mt-1 flex flex-wrap gap-1 ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
			{items.map((item) => (
				<button
					key={item.emoji}
					type='button'
					title={item.names.join(', ')}
					aria-label={`${item.emoji} ${item.count} reaction${item.count > 1 ? 's' : ''}${item.mine ? ', tap to remove' : ', tap to react'}`}
					aria-pressed={item.mine}
					onClick={() => onToggle(item.emoji)}
					className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition-colors ${
						item.mine
							? 'border-[#641368]/40 bg-purple-100 font-semibold text-[#641368] hover:bg-purple-200/70'
							: 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
					}`}
				>
					<span className='leading-none'>{item.emoji}</span>
					<span className='tabular-nums leading-none'>{item.count}</span>
				</button>
			))}
		</div>
	);
};
