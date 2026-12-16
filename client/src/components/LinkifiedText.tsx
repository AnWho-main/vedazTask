import { splitLinks } from '~/utils/links';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const renderHighlighted = (text: string, highlight?: string) => {
	const q = highlight?.trim();
	if (!q) return text;
	const parts = text.split(new RegExp(`(${escapeRegex(q)})`, 'gi'));
	return parts.map((chunk, i) =>
		i % 2 === 1 ? (
			<mark key={i} className='rounded bg-yellow-200 px-0.5 text-gray-900'>
				{chunk}
			</mark>
		) : (
			chunk
		)
	);
};

/** Message text with clickable links and optional search-match highlighting. */
const LinkifiedText = ({ text, className, highlight }: { text: string; className?: string; highlight?: string }) => (
	<span className={className}>
		{splitLinks(text).map((part, i) =>
			part.href ? (
				<a
					key={i}
					href={part.href}
					target='_blank'
					rel='noopener noreferrer'
					className='text-blue-600 underline underline-offset-2 break-all hover:text-blue-800'
					onClick={(e) => e.stopPropagation()}
				>
					{renderHighlighted(part.text, highlight)}
				</a>
			) : (
				<span key={i}>{renderHighlighted(part.text, highlight)}</span>
			)
		)}
	</span>
);

export default LinkifiedText;
