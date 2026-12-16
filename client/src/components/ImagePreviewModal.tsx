import { ImagePlus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MdSend } from 'react-icons/md';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';

export interface StagedImage {
	id: string;
	file: File;
	preview: string;
}

interface ImagePreviewModalProps {
	open: boolean;
	images: StagedImage[];
	maxImages: number;
	caption: string;
	onCaptionChange: (value: string) => void;
	onAddFiles: (files: File[]) => void;
	onRemove: (id: string) => void;
	onClose: () => void;
	onSend: () => void;
}

/** Full-size preview modal for staged photos with caption input and add/remove controls. */
export const ImagePreviewModal = ({
	open,
	images,
	maxImages,
	caption,
	onCaptionChange,
	onAddFiles,
	onRemove,
	onClose,
	onSend,
}: ImagePreviewModalProps) => {
	const [selectedIdx, setSelectedIdx] = useState(0);
	const addInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (selectedIdx >= images.length) setSelectedIdx(Math.max(0, images.length - 1));
	}, [images.length, selectedIdx]);

	const active = images[selectedIdx] || images[0];

	return (
		<Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent className='max-w-lg gap-3 p-4 sm:p-5'>
				<DialogTitle className='text-base font-semibold text-gray-900'>
					Preview {images.length > 1 ? `(${images.length} photos)` : 'photo'}
				</DialogTitle>

				<input
					ref={addInputRef}
					type='file'
					multiple
					accept='image/png,image/jpeg,image/jpg,image/gif,image/webp,image/avif'
					className='sr-only'
					onChange={(e) => {
						const files = e.target.files ? Array.from(e.target.files) : [];
						e.target.value = '';
						if (files.length) onAddFiles(files);
					}}
				/>

				{active && (
					<div className='flex max-h-[46vh] min-h-[200px] items-center justify-center overflow-hidden rounded-xl bg-gray-950/95 p-2'>
						<img src={active.preview} alt={active.file.name || 'Preview'} className='max-h-[42vh] w-auto max-w-full rounded-lg object-contain' />
					</div>
				)}

				<div className='flex items-center gap-2 overflow-x-auto py-1'>
					{images.map((img, idx) => (
						<div
							key={img.id}
							className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 ${
								idx === selectedIdx ? 'border-[#641368]' : 'border-transparent opacity-75 hover:opacity-100'
							}`}
						>
							<button type='button' onClick={() => setSelectedIdx(idx)} className='h-full w-full'>
								<img src={img.preview} alt={img.file.name || 'Thumbnail'} className='h-full w-full object-cover' />
							</button>
							<button
								type='button'
								aria-label={`Remove ${img.file.name || 'image'}`}
								onClick={() => onRemove(img.id)}
								className='absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black'
							>
								<X className='h-3 w-3' />
							</button>
						</div>
					))}
					{images.length < maxImages && (
						<button
							type='button'
							aria-label='Add more photos'
							onClick={() => addInputRef.current?.click()}
							className='flex h-14 w-14 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-purple-300 bg-purple-50/70 text-[10px] font-medium text-[#641368] hover:bg-purple-100'
						>
							<ImagePlus className='h-4 w-4' />
							Add
						</button>
					)}
				</div>

				<div className='flex items-end gap-2'>
					<textarea
						rows={2}
						value={caption}
						onChange={(e) => onCaptionChange(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === 'Enter' && !e.shiftKey) {
								e.preventDefault();
								onSend();
							}
						}}
						placeholder='Add a caption…'
						maxLength={4000}
						className='min-w-0 flex-1 resize-none rounded-xl border border-gray-200 px-3 py-2 text-sm text-gray-900 outline-none focus:border-purple-400 focus:ring-2 focus:ring-purple-100'
					/>
					<Button
						type='button'
						aria-label='Send photos'
						onClick={onSend}
						disabled={!images.length}
						className='h-10 shrink-0 rounded-full bg-[#641368] px-4 text-white hover:bg-[#7a1a7e]'
					>
						<MdSend className='mr-1' />
						Send
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
};
