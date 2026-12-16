import { ChevronDown, ChevronUp, LoaderCircle, Search, X } from 'lucide-react';
import { useEffect, useRef } from 'react';

interface ChatSearchBarProps {
	query: string;
	onQueryChange: (q: string) => void;
	searching: boolean;
	total: number;
	activeIndex: number;
	hasResults: boolean;
	onPrev: () => void;
	onNext: () => void;
	onClose: () => void;
}

/** Header search bar for stepping through message matches in a conversation. */
export const ChatSearchBar = ({
	query,
	onQueryChange,
	searching,
	total,
	activeIndex,
	hasResults,
	onPrev,
	onNext,
	onClose,
}: ChatSearchBarProps) => {
	const inputRef = useRef<HTMLInputElement>(null);
	useEffect(() => {
		inputRef.current?.focus();
	}, []);

	const trimmed = query.trim();

	return (
		<div className='flex items-center gap-2 border-b border-purple-100 bg-purple-50/60 px-3 py-2 sm:px-4'>
			<div className='flex min-w-0 flex-1 items-center gap-2 rounded-full border border-purple-200 bg-white px-3 py-1.5 shadow-sm focus-within:ring-2 focus-within:ring-purple-200'>
				<Search className='h-4 w-4 shrink-0 text-gray-400' />
				<input
					ref={inputRef}
					type='text'
					value={query}
					onChange={(e) => onQueryChange(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === 'Escape') onClose();
						else if (e.key === 'Enter') {
							e.preventDefault();
							if (e.shiftKey) onNext();
							else onPrev();
						}
					}}
					placeholder='Search in chat…'
					aria-label='Search in chat'
					className='min-w-0 flex-1 bg-transparent text-sm text-gray-900 outline-none placeholder:text-gray-400'
				/>
				{searching ? (
					<LoaderCircle className='h-4 w-4 shrink-0 animate-spin text-[#641368]' />
				) : trimmed ? (
					<span className='shrink-0 text-xs tabular-nums text-gray-500'>
						{total > 0 ? `${activeIndex + 1} of ${total}` : 'No matches'}
					</span>
				) : null}
			</div>
			<div className='flex items-center gap-1'>
				<button
					type='button'
					aria-label='Older match'
					title='Older match'
					disabled={!hasResults}
					onClick={onPrev}
					className='flex h-8 w-8 items-center justify-center rounded-full text-gray-600 hover:bg-white disabled:opacity-40'
				>
					<ChevronUp className='h-4 w-4' />
				</button>
				<button
					type='button'
					aria-label='Newer match'
					title='Newer match'
					disabled={!hasResults || activeIndex <= 0}
					onClick={onNext}
					className='flex h-8 w-8 items-center justify-center rounded-full text-gray-600 hover:bg-white disabled:opacity-40'
				>
					<ChevronDown className='h-4 w-4' />
				</button>
				<button
					type='button'
					aria-label='Close search'
					title='Close search'
					onClick={onClose}
					className='flex h-8 w-8 items-center justify-center rounded-full text-gray-600 hover:bg-white'
				>
					<X className='h-4 w-4' />
				</button>
			</div>
		</div>
	);
};
