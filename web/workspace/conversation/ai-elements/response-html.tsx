import { createElement, type ReactNode } from 'react';
import { parseFragment, serializeOuter, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { ResponseImage } from './response-image';
import { isLocalFileLink } from '../file-link';

const inline = new Set('a abbr b bdi bdo br cite code data del dfn em i img ins kbd mark q rp rt ruby s samp small span strong sub sup time u var wbr'.split(' '));
const blocks = new Set('address article aside blockquote caption col colgroup dd details div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup hr li main nav ol p pre section summary table tbody td tfoot th thead tr ul'.split(' '));
const markdownLiterals = /^[ \t]*```[^\n]*\n[\s\S]*?(?:^[ \t]*```[ \t]*$|(?![\s\S]))|`[^`\n]+`|\]\(<[^>\n]+>\)/gm;
const styles: Record<string, string> = {
  a: 'text-[#2455a3] underline underline-offset-2', blockquote: 'border-l-2 pl-3 text-slate-600',
  h1: 'text-xl font-semibold', h2: 'text-lg font-semibold', h3: 'text-base font-semibold',
  h4: 'font-semibold', h5: 'text-sm font-semibold', h6: 'text-xs font-semibold',
  ul: 'list-disc pl-6', ol: 'list-decimal pl-6', dt: 'font-semibold', dd: 'pl-4',
  table: 'w-full border-collapse', th: 'border border-slate-200 bg-slate-50 p-2', td: 'border border-slate-200 p-2',
  summary: 'cursor-pointer font-medium', pre: 'overflow-x-auto rounded bg-slate-50 p-3 whitespace-pre',
  code: 'rounded bg-slate-100 px-1 font-mono', kbd: 'rounded border px-1 font-mono',
};

// Keep Markdown delimiters and destinations out of the HTML parser. Only replace
// recognised elements, so Markdown around them still goes through the usual parser.
export function protectHtml(source: string) {
  const fragments = new Map<string, Html.Element>();
  if (!/<[a-z]/i.test(source)) return { text: source, fragments };
  let prefix = '\uE000html';
  while (source.includes(prefix)) prefix += 'x';
  // Keep offsets stable and restore escaped brackets as text, never as markup.
  const masked = source.replace(markdownLiterals, value => value.replace(/[<>]/g, ' '));
  const tree = parseFragment(masked, { sourceCodeLocationInfo: true });
  let cursor = 0, text = '';
  for (const node of tree.childNodes) {
    if (!('tagName' in node)) continue;
    const loc = node.sourceCodeLocation;
    if (!loc || loc.startOffset < cursor || (!blocks.has(node.tagName) && !inline.has(node.tagName))) continue;
    const key = `${prefix}${blocks.has(node.tagName) ? 'b' : 'i'}${fragments.size}\uE001`;
    if (!loc.endTag && !['br', 'hr', 'wbr', 'img', 'col', 'p', 'li', 'dt', 'dd'].includes(node.tagName)) continue;
    const raw = source.slice(loc.startOffset, loc.endOffset);
    if (raw !== masked.slice(loc.startOffset, loc.endOffset)) {
      const escaped = raw.replace(markdownLiterals,
        value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'));
      const restored = parseFragment(escaped).childNodes[0];
      if (!restored || !('tagName' in restored)) continue;
      fragments.set(key, restored);
    } else fragments.set(key, node);
    text += source.slice(cursor, loc.startOffset) + key;
    cursor = loc.endOffset;
  }
  return { text: text + source.slice(cursor), fragments };
}

export function renderHtml(element: Html.Element, options: {
  showImages: boolean; insideLink: boolean; safeHref: (value: string) => boolean;
  text: (value: string, insideLink: boolean, key: number) => ReactNode;
  literal: (value: string) => string;
}) {
  function render(node: Html.ChildNode, key: number, linked: boolean, literal: boolean, depth: number): ReactNode {
    if ('value' in node) return literal ? options.literal(node.value) : options.text(node.value, linked, key);
    if (!('tagName' in node) || depth > 64) return null;
    const tag = node.tagName;
    if ((!inline.has(tag) && !blocks.has(tag)) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
      return options.literal(serializeOuter(node));
    }
    const attr = (name: string) => node.attrs.find(a => a.name === name && !a.namespace)?.value;
    const props = { key, className: styles[tag], title: attr('title') };
    if (tag === 'img') {
      const src = attr('src')?.trim(), alt = attr('alt') || '图片';
      return options.showImages && src && options.safeHref(src)
        ? <ResponseImage key={key} href={src} alt={alt} insideLink={linked} /> : alt;
    }
    if (['br', 'wbr', 'hr', 'col'].includes(tag)) return createElement(tag, props);
    const children = node.childNodes.map((child, index) => {
      if ('value' in child && !child.value.trim() && !literal && tag !== 'pre' &&
          (/^(table|thead|tbody|tfoot|tr|colgroup)$/.test(tag) || (blocks.has(tag) && child.value.includes('\n')))) return null;
      return render(child, index, linked || tag === 'a', literal || tag === 'pre' || tag === 'code', depth + 1);
    });
    if (tag === 'a') {
      const href = attr('href')?.trim();
      if (linked || !href || !options.safeHref(href) || isLocalFileLink(href)) return children;
      const external = /^https?:\/\//i.test(href);
      return createElement('a', { ...props, href, target: external ? '_blank' : undefined, rel: external ? 'noreferrer noopener' : undefined }, children);
    }
    if (tag === 'details') return createElement(tag, { ...props, open: attr('open') !== undefined || undefined }, children);
    if (tag === 'td' || tag === 'th') {
      const span = (name: string) => Math.min(1000, Math.max(1, parseInt(attr(name) || '1', 10) || 1));
      return createElement(tag, { ...props, rowSpan: span('rowspan'), colSpan: span('colspan') }, children);
    }
    if (tag === 'table') return <div key={key} className="response-table max-w-full overflow-auto"><table className={styles.table}>{children}</table></div>;
    return createElement(tag, props, children);
  }
  return render(element, 0, options.insideLink, false, 0);
}
