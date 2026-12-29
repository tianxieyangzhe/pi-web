import { ImageOff } from 'lucide-react';
import { createContext, useContext, useEffect, useState } from 'react';
import { Button } from '../../components/button';
import { PreviewDialog, type ImagePreview } from '../../components/preview-dialog';
import { sessionImageUrl, type ImageToolDetails, type SessionImageReference } from '../../../src/domain/conversation-images';
import { downloadFile } from '../../api/file-download';

type AttachmentPreview = { sessionBase: string | null; preview: (image: ImagePreview) => void };
export const AttachmentPreviews = createContext<AttachmentPreview | null>(null);
export const ConversationImages = createContext<AttachmentPreview & {
  locked: boolean;
  previewText: (file: { name: string; text: string }) => void;
  attach: (file: SessionImageReference) => void;
} | null>(null);

export function TextPreviewDialog({ file, onClose }: { file: { name: string; text: string }; onClose: () => void }) {
  return <PreviewDialog name={file.name} onClose={onClose}>
    <pre className="m-0 max-h-[80dvh] max-w-[80vw] overflow-auto whitespace-pre-wrap break-words bg-slate-50 p-4 text-sm leading-6 text-slate-800">{file.text}</pre>
  </PreviewDialog>;
}

export function ImageResultStatus({ title, reason }: { title: string; reason?: string }) {
  return <div role="status" className="conversation-image-placeholder flex h-[128px] w-[480px] max-w-full self-start flex-col items-center gap-2 rounded-xl border border-slate-300 p-3 text-center text-sm text-red-800">
    <ImageOff size={26} className="shrink-0" aria-hidden="true" />
    <div className="font-semibold">{title}</div>
    {reason && <div className="min-h-0 w-full overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{reason}</div>}
  </div>;
}

export function ImageToolProjection({ details, toolName, preparing = false }: { details: ImageToolDetails; toolName?: unknown; preparing?: boolean }) {
  const actions = useContext(ConversationImages);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState('');
  const pending = details.stage === 'waiting' || details.stage === 'saving';
  useEffect(() => {
    if (!pending || preparing) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pending, preparing]);
  const [w, h] = details.size?.split(/[x:]/).map(Number) ?? [];
  const ratio = w > 0 && h > 0 ? w / h : 1;
  const images = new Map(details.images?.map((image, index) => [image.index ?? index, image]));
  const failures = new Map(details.failures?.map(item => [item.index, item.error]));
  const count = Math.max(details.count, ...[...images.keys(), ...failures.keys()].map(index => index + 1));
  const editable = !!actions && !actions.locked;
  const failed = details.stage === 'failed' || details.stage === 'unknown';
  const status = details.stage === 'unknown' ? '图片结果未确认' : toolName === 'edit_image' ? '图片修改失败' : '图片生成失败';
  return <div className="my-3 grid w-full min-w-0 max-w-[48rem] gap-2">
    <div className={`grid min-w-0 gap-2 ${count > 1 ? 'grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))]' : ''}`}>
      {Array.from({ length: count }, (_, index) => {
        const asset = images.get(index);
        const imageRatio = asset?.width && asset.height ? asset.width / asset.height : ratio;
        const frame = { maxWidth: `min(100%, ${imageRatio * 64}dvh, ${imageRatio * 38}rem)` };
        if (!asset || !actions?.sessionBase) return pending
          ? <div key={index} data-waiting="" aria-hidden="true" className="conversation-image-placeholder w-full rounded-lg" style={{ ...frame, aspectRatio: ratio }} />
          : <ImageResultStatus key={index} title={status} reason={failures.get(index) ?? details.error ?? '图片未保存'} />;
        const src = sessionImageUrl(actions.sessionBase, asset.ref);
        return <div className="w-full min-w-0 space-y-2" key={index} style={frame}>
          <Button variant="ghost" size="row" className="overflow-hidden p-0!" type="button" aria-label={`查看第 ${index + 1} 张原图`} onClick={() => actions.preview({ src, name: asset.name })}>
            <img src={src} alt="" width={asset.width} height={asset.height} loading="lazy" decoding="async" className="block h-auto w-full rounded-lg bg-slate-100" />
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void downloadFile(src, asset.name).catch(cause => setError(String(cause)))}>下载原图</Button>
            <Button type="button" disabled={!editable} onClick={() => actions.attach({ imageRef: asset.ref, name: asset.name })}>继续编辑</Button>
          </div>
        </div>;
      })}
    </div>
    {pending && <p className="text-xs text-slate-600" role="status">
      {preparing ? toolName === 'edit_image' ? '正在准备修改图片' : '正在准备生成图片'
        : details.stage === 'saving' ? '正在保存图片' : toolName === 'edit_image' ? '正在修改图片' : '正在生成图片'}
      {' · '}{details.count} 张{!preparing && ` · 已用 ${Math.max(0, Math.floor((now - details.startedAt) / 1000))} 秒`}
    </p>}
    {error && <p className="break-words text-xs text-red-700" role="status">{error}</p>}
    {failed && images.size > 0 && details.error && <p className="break-words text-xs text-red-700" role="status">{details.error}</p>}
  </div>;
}
