import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from './button';

export function PreviewDialog({ name, onClose, actions, children }: { name: string; onClose: () => void; actions?: ReactNode; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);
  function dismiss() {
    dialog.current?.close();
    onClose();
  }
  return <dialog ref={dialog} aria-label={name} onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}
    className="preview-dialog m-auto max-h-[92dvh] max-w-[94vw] overflow-auto rounded-xl bg-white p-0 shadow-xl backdrop:bg-black/70">
    <div className="grid min-w-0 gap-2 p-3">
      {children}
      <div className="flex flex-wrap items-center gap-2">
        {actions}
        <Button type="button" className="ml-auto" onClick={dismiss}>关闭</Button>
      </div>
    </div>
  </dialog>;
}

export type ImagePreview = { src: string; name: string };

export function ImagePreviewDialog({ image, onClose, actions, onError }: { image: ImagePreview; onClose: () => void; actions?: ReactNode; onError?: () => void }) {
  return <PreviewDialog name={image.name} onClose={onClose} actions={actions}>
    <img src={image.src} alt={image.name} onError={onError} className="max-h-[78dvh] max-w-full justify-self-center object-contain" />
  </PreviewDialog>;
}
