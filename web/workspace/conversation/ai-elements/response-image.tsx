import { createContext, useContext, useEffect, useState } from 'react';
import { isLocalFileLink } from '../file-link';

export const LocalImageLoader = createContext<((href: string, signal: AbortSignal) => Promise<Blob>) | null>(null);

export function ResponseImage({ href, alt, insideLink }: { href: string; alt: string; insideLink: boolean }) {
  const load = useContext(LocalImageLoader);
  const remote = /^https?:\/\//i.test(href);
  const local = !href.startsWith('#') && isLocalFileLink(href);
  const [source, setSource] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!load || !local || remote) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setSource(undefined);
    setFailed(false);
    void load(href, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setSource(objectUrl);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [href, load, local, remote]);

  if (!remote && !local) return <>{alt || '图片'}</>;
  const src = remote ? href : source;
  const content = src && !failed
    ? <img src={src} alt={alt || '图片'} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="my-2 block max-h-[32rem] max-w-full rounded object-contain" onError={() => setFailed(true)}/>
    : <>{alt || '查看图片'}</>;
  if (insideLink) return content;
  return <a href={href} className="text-[#2455a3] underline underline-offset-2" target={remote ? '_blank' : undefined} rel={remote ? 'noreferrer noopener' : undefined}>{content}</a>;
}
