import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Button } from '../../../components/button';
import { useDarkTheme } from '../../../components/theme';
import { PreviewDialog } from '../../../components/preview-dialog';
import { CopyCodeButton } from './copy-code-button';

const darkForeground = '#e0e8f4';

// Mermaid style/classDef can give a node a light fill while its label inherits the dark theme's pale text.
function readableNodeLabels(svg: string) {
  if (!svg.includes('class="node"')) return svg;
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return svg;
  const cache = new Map<string, number>();
  function luminance(color: string) {
    if (!ctx || !color || color.includes('var(') || !CSS.supports('color', color)) return;
    const cached = cache.get(color);
    if (cached !== undefined) return cached;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = 'transparent';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data;
    if (alpha !== 255) return;
    const linear = (v: number) => v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4;
    const value = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    cache.set(color, value);
    return value;
  }
  let changed = false;
  for (const node of doc.querySelectorAll('g.node')) {
    const shape = node.querySelector(':scope > [fill]:not(text):not([fill="none"])');
    const bg = luminance(shape?.getAttribute('fill') ?? '');
    if (bg === undefined) continue;
    for (const label of node.querySelectorAll('text')) {
      const fill = label.getAttribute('fill');
      const fg = luminance(!fill || fill === 'var(--_text)' ? darkForeground : fill);
      if (fg === undefined || (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05) >= 4.5) continue;
      label.setAttribute('fill', bg > 0.179 ? '#000' : '#fff');
      changed = true;
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : svg;
}

export function MermaidDiagram({ code }: { code: string }) {
  const dark = useDarkTheme();
  const [source, setSource] = useState(false);
  const [preview, setPreview] = useState(false);
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    let disposed = false;
    let objectUrl: string | undefined;
    void import('beautiful-mermaid').then(({ renderMermaidSVG }) => {
      if (disposed) return;
      // The renderer requires spaces around embedded dotted-edge labels.
      const diagram = /^\s*(?:flowchart|graph)\b/i.test(code)
        ? code.replace(/^(\s*[\w-]+\s+)-\.([^\n.]+?)\.->/gm, '$1-. $2 .->')
        : code;
      const svg = renderMermaidSVG(diagram, dark ? {
        bg: '#171e29', fg: darkForeground, accent: '#61dbaf', line: '#97acc6',
        surface: '#232f42', border: '#516683', font: 'system-ui',
      } : {
        bg: '#ffffff', fg: '#24354e', accent: '#047857', line: '#64748b',
        surface: '#f0f7ff', border: '#a9bfd9', font: 'system-ui',
      }).replace(/@import url\([^\n]*?\);/g, '');
      // Keep SVG in an image context, outside the page DOM.
      objectUrl = URL.createObjectURL(new Blob([dark ? readableNodeLabels(svg) : svg], { type: 'image/svg+xml' }));
      setUrl(objectUrl);
    }).catch(() => { if (!disposed) setUrl(null); });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [code, dark]);

  return <figure className="m-0 min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white">
    <figcaption className="flex items-center gap-1 border-b border-slate-100 bg-slate-50 pl-4 text-xs text-slate-500">
      <span className="mr-auto">Mermaid</span>
      {url && <Button type="button" variant="ghost" aria-haspopup="dialog" onClick={() => setPreview(true)}>放大预览</Button>}
      {url && <Button type="button" variant="ghost" onClick={() => setSource(value => !value)}>{source ? '查看图表' : '查看源码'}</Button>}
      <CopyCodeButton text={code} label="复制图表源码" />
    </figcaption>
    {source || url === null
      ? <pre className="m-0 overflow-auto p-3 font-mono text-xs leading-5 whitespace-pre"><code>{code}</code></pre>
      : url ? <div className="max-h-[70dvh] overflow-auto p-2">
          <img src={url} alt="Mermaid 图表" className="mx-auto block max-w-none" onError={() => setUrl(null)} />
        </div>
        : <div role="status" className="p-4 text-center text-sm text-slate-500">正在绘制图表…</div>}
    {preview && url && <DiagramPreview url={url} onClose={() => setPreview(false)} />}
  </figure>;
}

const maxZoom = 8;

function DiagramPreview({ url, onClose }: { url: string; onClose: () => void }) {
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const node = viewport.current!;
    function wheel(event: WheelEvent) {
      if (!event.deltaY) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 16);
      scaleDiagram(node, Math.exp(-Math.sign(delta) * Math.min(0.35, Math.abs(delta) / 400)), setZoom, event);
    }
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, []);

  return <PreviewDialog name="Mermaid 图表预览" onClose={onClose} actions={<>
    <Button type="button" size="icon" aria-label="缩小" disabled={zoom <= 1} onClick={() => scaleDiagram(viewport.current!, 1 / 1.5, setZoom)}><Minus /></Button>
    <span className="w-12 text-center text-xs text-slate-600 tabular-nums">{Math.round(zoom * 100)}%</span>
    <Button type="button" size="icon" aria-label="放大" disabled={zoom >= maxZoom} onClick={() => scaleDiagram(viewport.current!, 1.5, setZoom)}><Plus /></Button>
    <Button type="button" onClick={() => scaleDiagram(viewport.current!, 0, setZoom)}>全图</Button>
    <span className="hidden text-xs text-slate-500 md:inline">点击放大 · 滚轮缩放 · 拖动查看</span>
  </>}>
    <div ref={viewport} className={`h-[calc(92dvh-4rem)] w-[calc(94vw-1.5rem)] touch-none overflow-hidden select-none ${zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        const node = event.currentTarget;
        node.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: node.scrollLeft, top: node.scrollTop, moved: false };
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (!start || event.pointerId !== start.id) return;
        const dx = event.clientX - start.x, dy = event.clientY - start.y;
        if (!start.moved && Math.hypot(dx, dy) < 4) return;
        start.moved = true;
        event.currentTarget.scrollTo(start.left - dx, start.top - dy);
      }}
      onPointerUp={event => {
        const start = drag.current;
        if (start?.id !== event.pointerId) return;
        drag.current = null;
        if (!start.moved) scaleDiagram(event.currentTarget, zoom === 1 ? 3 : 1.5, setZoom, event);
      }}
      onLostPointerCapture={() => { drag.current = null; }}>
      <img src={url} alt="Mermaid 图表" draggable={false} className="block h-full w-full max-w-none object-contain" />
    </div>
  </PreviewDialog>;
}

function scaleDiagram(node: HTMLDivElement, factor: number, setZoom: (value: number) => void, point?: { clientX: number; clientY: number }) {
  const image = node.querySelector('img')!;
  const bounds = node.getBoundingClientRect();
  const previous = image.getBoundingClientRect().width / bounds.width;
  const next = Math.max(1, Math.min(maxZoom, previous * factor));
  const x = point ? point.clientX - bounds.left : bounds.width / 2;
  const y = point ? point.clientY - bounds.top : bounds.height / 2;
  // Keep the chosen point stationary even when a tall diagram has wide side margins.
  const left = (node.scrollLeft + x) * next / previous - x;
  const top = (node.scrollTop + y) * next / previous - y;
  image.style.width = image.style.height = `${next * 100}%`;
  node.scrollTo(left, top);
  setZoom(next);
}
