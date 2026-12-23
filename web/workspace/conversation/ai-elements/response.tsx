import { memo, createContext, useContext, type ReactNode } from "react";
import { protectHtml, renderHtml } from './response-html';
import { ResponseImage } from './response-image';
import { CopyCodeButton } from './copy-code-button';
import { MermaidDiagram } from './mermaid-diagram';
import katex from "katex";
import { protectMath, type Formula } from "./math";

type InlineToken = { kind: "html" | "text" | "code" | "strong" | "emphasis" | "strike" | "link" | "image" | "math"; value: string; href?: string };

function MathFormula({ formula }: { formula: Formula }) {
  const original = <span className="whitespace-pre-wrap">{formula.source}</span>;
  if (!formula.complete) return original;
  try {
    const html = katex.renderToString(formula.tex, {
      displayMode: formula.display,
      fleqn: formula.display,
      throwOnError: true,
      trust: false,
      strict: "error",
      maxSize: 20,
      maxExpand: 1000,
      macros: {},
    });
    // Only KaTeX-generated markup is inserted; message HTML remains inert.
    return <span className={formula.display ? "block min-w-0 max-w-full overflow-x-auto overflow-y-hidden [&_.katex-display]:m-0 [&_.katex-display]:text-left [&_.katex-display>.katex]:pl-0" : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
  } catch {
    return original;
  }
}

function isSafeHref(href: string) {
  const value = href.trim();
  if (!value || /[\u0000-\u001f]/.test(value)) return false;
  if (value.startsWith("#") || value.startsWith("/") && !value.startsWith("//") || value.startsWith("./") || value.startsWith("../")) return true;
  try {
    return ["http:", "https:", "mailto:", "file:", "sandbox:"].includes(new URL(value).protocol);
  } catch {
    return !/^[a-z][a-z\d+.-]*:/i.test(value) && !value.startsWith("//");
  }
}

const ShowImages = createContext(false);
const emptyFragments: ReturnType<typeof protectHtml>['fragments'] = new Map();
const HtmlFragments = createContext(emptyFragments);

function tokenizeInline(value: string, showImages: boolean): InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern = /(\uE000htmlx*[bi]\d+\uE001|\uE000mathx*\d+\uE001|`[^`]+`|!?\[[^\]]*\]\((?:<[^<>\r\n]+>|[^\s)]+)(?:[ \t]+[^)\r\n]*)?\)|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*]+\*|_[^_]+_)/g;
  let cursor = 0;

  for (const match of value.matchAll(pattern)) {
    const token = match[0];
    const start = match.index ?? cursor;
    if (start > cursor) tokens.push({ kind: "text", value: value.slice(cursor, start) });

    if (token.startsWith("\uE000html")) {
      tokens.push({ kind: 'html', value: token });
    } else if (token.startsWith("\uE000")) {
      tokens.push({ kind: "math", value: token });
    } else if (token.startsWith("`")) {
      tokens.push({ kind: "code", value: token.slice(1, -1) });
    } else if (token.startsWith('[') || token.startsWith('![')) {
      const image = token.startsWith('![');
      const separator = token.indexOf('](');
      const label = token.slice(image ? 2 : 1, separator);
      const destination = token.slice(separator + 2, -1);
      const href = destination.startsWith('<') ? destination.slice(1, destination.indexOf('>')).replace(/ /g, '%20') : destination.split(/\s+/, 1)[0];
      if (image && !showImages) tokens.push({ kind: 'text', value: '!' });
      const kind = image && showImages ? 'image' : 'link';
      tokens.push(isSafeHref(href) ? { kind, value: label, href } : { kind: 'text', value: label });
    } else if (token.startsWith("**") || token.startsWith("__")) {
      tokens.push({ kind: "strong", value: token.slice(2, -2) });
    } else if (token.startsWith("~~")) {
      tokens.push({ kind: "strike", value: token.slice(2, -2) });
    } else {
      tokens.push({ kind: "emphasis", value: token.slice(1, -1) });
    }
    cursor = start + token.length;
  }

  if (cursor < value.length) tokens.push({ kind: "text", value: value.slice(cursor) });
  return tokens;
}

function InlineMarkdown({ value, formulas, insideLink = false }: { value: string; formulas: Map<string, Formula>; insideLink?: boolean }) {
  const nodes: ReactNode[] = [];
  const showImages = useContext(ShowImages);
  const fragments = useContext(HtmlFragments);
  tokenizeInline(value, showImages).forEach((token, index) => {
    if (token.kind === 'html') {
      const element = fragments.get(token.value);
      if (!element) { nodes.push(token.value); return; }
      const literal = (text: string) => text.replace(/\uE000mathx*\d+\uE001/g, key => formulas.get(key)?.source ?? key);
      nodes.push(<HtmlFragments.Provider key={index} value={emptyFragments}>{renderHtml(element, {
        showImages, insideLink, safeHref: isSafeHref, literal,
        text: (text, linked, key) => <InlineMarkdown key={key} value={text} formulas={formulas} insideLink={linked} />,
      })}</HtmlFragments.Provider>);
    } else if (token.kind === "math") {
      const formula = formulas.get(token.value);
      nodes.push(formula ? <MathFormula key={index} formula={formula} /> : token.value);
    }
    else if (token.kind === "code") nodes.push(<code className="rounded border border-[#e7ebf2] bg-[#f4f6fa] px-1 py-0.5 font-mono text-[.9em] text-[#37517c]" key={index}>{token.value}</code>);
    else if (token.kind === "strong") nodes.push(<strong className="font-semibold" key={index}><InlineMarkdown formulas={formulas} value={token.value} insideLink={insideLink} /></strong>);
    else if (token.kind === "emphasis") nodes.push(<em key={index}><InlineMarkdown formulas={formulas} value={token.value} insideLink={insideLink} /></em>);
    else if (token.kind === "strike") nodes.push(<del key={index}><InlineMarkdown formulas={formulas} value={token.value} insideLink={insideLink} /></del>);
    else if (token.kind === 'image' && token.href) nodes.push(<ResponseImage key={`${index}:${token.href}`} href={token.href} alt={token.value} insideLink={insideLink}/>);
    else if (token.kind === "link") {
      if (insideLink) { nodes.push(<InlineMarkdown formulas={formulas} key={index} value={token.value} insideLink />); return; }
      const external = /^https?:\/\//i.test(token.href ?? "");
      nodes.push(<a className="text-[#2455a3] underline underline-offset-2" key={index} href={token.href} target={external ? "_blank" : undefined} rel={external ? "noreferrer noopener" : undefined}><InlineMarkdown formulas={formulas} value={token.value} insideLink /></a>);
    }
    else nodes.push(...token.value.split("\n").flatMap((line, lineIndex) => lineIndex === 0 ? [line] : [<br key={`${index}-${lineIndex}`} />, line]));
  });
  return <>{nodes}</>;
}

function splitTableRow(value: string) {
  return value.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function isTableSeparator(value: string) {
  const cells = splitTableRow(value);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isBlockStart(lines: string[], index: number) {
  const line = lines[index] ?? "";
  return /^\s*```/.test(line)
    || /^#{1,6}\s/.test(line)
    || /^\s*>/.test(line)
    || /^\s*(?:[-*_]\s*){3,}$/.test(line)
    || /^\s*(?:[-+*]|\d+[.)])\s+/.test(line)
    || Boolean(lines[index + 1] && line.includes("|") && isTableSeparator(lines[index + 1]));
}

function renderBlocks(source: string, prefix: string, formulas: Map<string, Formula>): ReactNode[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }

    const fence = line.match(/^\s*```\s*([\w.+-]*)/);
    if (fence) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) codeLines.push(lines[index++]);
      const complete = index < lines.length;
      if (complete) index += 1;
      const code = codeLines.join("\n");
      if (complete && fence[1].toLowerCase() === 'mermaid' && code.length <= 32000
        && /^(?:flowchart|graph|stateDiagram(?:-v2)?|sequenceDiagram|classDiagram|erDiagram|xychart(?:-beta)?)\b/i.test(code.replace(/^\s*%%.*$/gm, '').trimStart())) {
        blocks.push(<MermaidDiagram key={`${prefix}-${blocks.length}-${code}`} code={code} />);
        continue;
      }
      const shell = /^(?:bash|sh|shell|zsh|fish|console|cmd|bat|powershell|pwsh|terminal)$/i.test(fence[1]);
      blocks.push(<div className="response-code-block flex min-w-0 max-w-full items-start rounded-lg border border-[#e2e9f4] bg-[#f6f8fc]" key={`${prefix}-${blocks.length}`}>
        <div className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
          <pre className="m-0 min-w-max whitespace-pre p-3 font-mono text-xs leading-5 text-[#29364c] [overflow-wrap:normal]"><code className={`block [font:inherit]${fence[1] ? ` language-${fence[1]}` : ""}`}>{code}</code></pre>
        </div>
        <CopyCodeButton text={code} label={shell ? '复制命令' : '复制代码'} />
      </div>);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const content = <InlineMarkdown formulas={formulas} value={heading[2]} />;
      const key = `${prefix}-${blocks.length}`;
      if (level === 1) blocks.push(<h1 className="m-0 text-xl font-semibold tracking-tight" key={key}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 className="m-0 text-lg font-semibold tracking-tight" key={key}>{content}</h2>);
      else if (level === 3) blocks.push(<h3 className="m-0 text-base font-semibold" key={key}>{content}</h3>);
      else if (level === 4) blocks.push(<h4 className="m-0 font-semibold" key={key}>{content}</h4>);
      else if (level === 5) blocks.push(<h5 className="m-0 text-sm font-semibold" key={key}>{content}</h5>);
      else blocks.push(<h6 className="m-0 text-xs font-semibold uppercase tracking-wide" key={key}>{content}</h6>);
      index += 1;
      continue;
    }

    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      blocks.push(<hr className="w-full border-0 border-t border-[#e4eaf3]" key={`${prefix}-${blocks.length}`} />);
      index += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) quoteLines.push(lines[index++].replace(/^\s*>\s?/, ""));
      blocks.push(<blockquote className="m-0 border-l-[3px] border-[#b8cdf2] py-0.5 pl-3.5 text-[#60708a]" key={`${prefix}-${blocks.length}`}>{renderBlocks(quoteLines.join("\n"), `${prefix}-quote-${blocks.length}`, formulas)}</blockquote>);
      continue;
    }

    const listMatch = line.match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.*)$/);
    if (listMatch) {
      const ordered = Boolean(listMatch[2]);
      const items: string[] = [];
      while (index < lines.length) {
        const item = lines[index].match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.*)$/);
        if (!item || Boolean(item[2]) !== ordered) break;
        items.push(item[3]);
        index += 1;
      }
      const key = `${prefix}-${blocks.length}`;
      if (ordered) blocks.push(<ol className="m-0 grid list-decimal gap-1.5 pl-6" key={key}>{items.map((item, itemIndex) => <li key={itemIndex}><InlineMarkdown formulas={formulas} value={item} /></li>)}</ol>);
      else blocks.push(<ul className="m-0 grid list-disc gap-1.5 pl-6" key={key}>{items.map((item, itemIndex) => <li key={itemIndex}><InlineMarkdown formulas={formulas} value={item} /></li>)}</ul>);
      continue;
    }

    if (index + 1 < lines.length && line.includes("|") && isTableSeparator(lines[index + 1])) {
      const headers = splitTableRow(line);
      const alignments = splitTableRow(lines[index + 1]).map((cell) => cell.startsWith(":") ? cell.endsWith(":") ? "center" : "left" : cell.endsWith(":") ? "right" : undefined);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) rows.push(splitTableRow(lines[index++]));
      blocks.push(<div className="response-table max-w-full overflow-auto" key={`${prefix}-${blocks.length}`}><table className="w-full border-collapse text-[.92em]"><thead><tr>{headers.map((cell, cellIndex) => <th className="min-w-[84px] border border-[#e1e8f2] bg-[#f5f8fd] px-2.5 py-2 font-semibold text-[#3b4c68]" key={cellIndex} style={{ textAlign: alignments[cellIndex] }}><InlineMarkdown formulas={formulas} value={cell} /></th>)}</tr></thead><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{headers.map((_, cellIndex) => <td className="min-w-[84px] border border-[#e1e8f2] px-2.5 py-2 align-top" key={cellIndex} style={{ textAlign: alignments[cellIndex] }}><InlineMarkdown formulas={formulas} value={row[cellIndex] ?? ""} /></td>)}</tr>)}</tbody></table></div>);
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() && !(paragraph.length > 0 && isBlockStart(lines, index))) paragraph.push(lines[index++]);
    const value = paragraph.join("\n");
    const Container = /\uE000htmlx*b\d+\uE001/.test(value) ? 'div' : 'p';
    blocks.push(<Container className="m-0" key={`${prefix}-${blocks.length}`}><InlineMarkdown value={value} formulas={formulas} /></Container>);
  }

  return blocks;
}

export const Response = memo(function Response({ children, className = "", showImages = false }: { children: string; className?: string; showImages?: boolean }) {
  const { text, formulas } = protectMath(children.replace(/\r\n?/g, "\n"));
  const html = protectHtml(text);
  return <div className={`markdown-response grid min-w-0 gap-2.5 break-words whitespace-normal [&>*]:min-w-0 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 ${className}`.trim()}><ShowImages.Provider value={showImages}><HtmlFragments.Provider value={html.fragments}>{renderBlocks(html.text, "response", formulas)}</HtmlFragments.Provider></ShowImages.Provider></div>;
});
