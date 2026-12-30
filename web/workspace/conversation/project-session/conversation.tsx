import { imageToolWaiting, isImageTool, readSessionImageLabel, sessionImageUrl, type ActiveImage, type ImageToolDetails } from '../../../../src/domain/conversation-images';
import { AttachmentPreviews, ImageResultStatus, ImageToolProjection } from '../conversation-images';
import { memo, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Bot, LoaderCircle } from "lucide-react";
import type { SessionTree } from "../../../domain/models";
import { Button } from "../../../components/button";
import { Response } from "../ai-elements/response";
import { CopyCodeButton } from "../ai-elements/copy-code-button";
import { isReferenceEntry, referenceTreeProjection } from "../reference-tree-projection";
import { contentBlocks, retryGroups, temporaryMessage, type RetryGroup } from "../session-tree-projection";
import type { TemporaryNode } from "../use-session-tree";
import type { SessionRunMetrics, SessionTokenUsage } from "../../../../src/domain/session-run-metrics";

const rawClass = "m-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-4 text-zinc-400 [overflow-wrap:anywhere]";
const Raw = memo(function Raw({ value }: { value: unknown }) { return <pre className={rawClass}>{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre>; });
export function Disclosure({ title, children, open = false, onOpenChange, entryIds, failure = false }: { title: string; children: ReactNode; open?: boolean; entryIds?: string[]; failure?: boolean; onOpenChange?:(open:boolean)=>void }) {
  const [visited,setVisited]=useState(open);
  return <details data-group-entries={entryIds && !visited && !open ? JSON.stringify(entryIds) : undefined} open={onOpenChange ? open : open || undefined} onToggle={event=>{if(event.target===event.currentTarget){if(event.currentTarget.open)setVisited(true);onOpenChange?.(event.currentTarget.open);}}} className="min-w-0 text-[10px] leading-4 text-zinc-400"><summary className={`w-fit cursor-pointer focus-visible:outline-2 ${failure ? 'text-xs leading-5 text-amber-800' : ''}`}>{title}</summary><div className="grid min-w-0 gap-1 pt-1">{(visited||open)&&children}</div></details>;
}
function RetryDetails({ group, live }: { group?: RetryGroup; live?: TemporaryNode }) {
  const event = live?.events.at(-1);
  const info = event?.payload as { attempt?: number; maxAttempts?: number; delayMs?: number; success?: boolean } | undefined;
  const count = info?.attempt ?? live?.events.filter(item => item.type === 'auto_retry_start').length;
  let title = group?.title ?? '自动重试已结束';
  let failed = group?.failed ?? false;
  if (event?.type === 'auto_retry_start') {
    failed = false;
    const delay = typeof info?.delayMs === 'number' ? ` · 计划等待 ${info.delayMs / 1000} 秒` : '';
    title = live?.retryOutput ? `重试 ${count} 次，已恢复输出` : `自动重试 ${count} / ${info?.maxAttempts ?? '?'}${delay}`;
  } else if (event?.type === 'auto_retry_end' && typeof info?.success === 'boolean') {
    failed = !info.success;
    title = failed ? `重试 ${count} 次后仍失败` : `重试 ${count} 次，已恢复`;
  }
  return <Disclosure title={title} failure={failed} entryIds={group?.nodes.map(node => node.id)}>
    {group?.nodes.map(node => <div key={node.id} data-entry-id={node.id}><Raw value={node} /></div>)}
    {live && <Raw value={live.events} />}
  </Disclosure>;
}
function inputExcerpt(content: unknown) {
  const text = contentBlocks(content).filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
  return text.slice(0, 320) || '图片或附件';
}

function UserMessage({ children }: { children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    function fitBubble() {
      if (!element || element.querySelector('[data-history-placeholder]')) return;
      const { width, height } = element.getBoundingClientRect();
      if (width > 0 && width < height + 12) {
        element.style.minInlineSize = `min(100cqi - 8px, 44rem, ${Math.ceil(height + 12)}px)`;
      }
    }
    fitBubble();
    const observer = new ResizeObserver(fitBubble);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <div className="flex min-w-0 items-start gap-2 py-9">
    <Bot aria-hidden="true" size={24} className="mt-[9px] shrink-0 text-emerald-700" />
    <div className="conversation-user-layout min-w-0 flex-1">
      <article className="conversation-user w-fit min-w-0 text-left">
        <div ref={body} className="conversation-user-body">
          <div className="conversation-user-content grid min-w-0 gap-1">{children}</div>
        </div>
      </article>
    </div>
  </div>;
}
function UserInputPreview({children}:{children:ReactNode}) {
  const content=useRef<HTMLDivElement>(null);
  const [expanded,setExpanded]=useState(false),[overflow,setOverflow]=useState(false);
  useEffect(()=>{
    const node=content.current;if(!node)return;
    const measure=()=>setOverflow(node.getBoundingClientRect().height>432);
    measure();
    if(typeof ResizeObserver==='undefined')return;
    const observer=new ResizeObserver(measure);observer.observe(node);
    return()=>observer.disconnect();
  },[]);
  return <div className="min-w-0"><div className={expanded?'':'max-h-[27rem] overflow-hidden'}><div ref={content}>{children}</div></div>{overflow&&<Button variant="ghost" onClick={()=>setExpanded(value=>!value)} aria-expanded={expanded}>{expanded?'收起':'展开'}</Button>}</div>;
}
function emptyAssistant(message:Record<string,unknown>) {
  return message.role==='assistant'&&message.errorMessage==null&&contentBlocks(message.content).every(block=>block.type==='text'&&typeof block.text==='string'&&!block.text.trim());
}
function AttachmentThumbnail({ src, name }: { src: string; name: string }) {
  const images = useContext(AttachmentPreviews);
  const thumbnail = <img src={src} alt={name} width={64} height={64} loading="lazy" decoding="async"
    className="attachment-thumbnail size-16 shrink-0 rounded-md object-cover" onLoad={event=>{event.currentTarget.dataset.loaded='';}} />;
  if (!images) return thumbnail;
  return <Button variant="ghost" size="row" type="button" className="w-fit! p-0!"
    aria-label={`查看原图 · ${name}`} onClick={() => images.preview({ src, name })}>{thumbnail}</Button>;
}

function ReferenceThumbnails({ content }: { content: unknown }) {
  const images = useContext(AttachmentPreviews);
  const thumbnails = contentBlocks(content).flatMap((block, index) => {
    if (block.type === 'image' && typeof block.data === 'string' && typeof block.mimeType === 'string'
      && ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(block.mimeType)) {
      return [<AttachmentThumbnail key={index} src={`data:${block.mimeType};base64,${block.data}`} name="参考图片" />];
    }
    const reference = block.type === 'text' ? readSessionImageLabel(block.text) : undefined;
    if (reference && images?.sessionBase) {
      return [<AttachmentThumbnail key={index} src={sessionImageUrl(images.sessionBase, reference.imageRef)} name={reference.name} />];
    }
    return [];
  });
  return thumbnails.length ? <div className="flex flex-wrap gap-2" aria-label="图片附件">{thumbnails}</div> : null;
}

const MessageContent = memo(function MessageContent({ message }: { message: Record<string, unknown> }) {
  if(emptyAssistant(message))return <Disclosure title="该回复节点没有正文"><Raw value={message}/></Disclosure>;
  const error = message.errorMessage == null ? null : String(message.errorMessage);
  const content = <div className={`grid min-w-0 gap-1 text-sm leading-6 [overflow-wrap:anywhere] ${message.role === 'user' ? '' : 'text-zinc-800'}`}>
    {contentBlocks(message.content).map((block, index) => {
      if (block.type === "text") return <Response key={index} className={message.role === 'assistant' ? "conversation-prose" : "leading-6"} showImages={message.role === 'assistant'}>{block.text ?? ""}</Response>;
      if (block.type === "thinking") return <Disclosure key={index} title="Thinking">
        <div className="whitespace-pre-wrap text-[10px] leading-4">{typeof block.thinking === "string" && block.thinking.trim() ? block.thinking : "该节点未包含可显示的思考正文。"}</div>
        <Disclosure title="完整原始思考节点"><Raw value={block} /></Disclosure>
      </Disclosure>;
      if (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string" && ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(block.mimeType)) {
        const assistant = message.role === 'assistant';
        const image = <img src={`data:${block.mimeType};base64,${block.data}`} alt={assistant ? '回答图片' : '本轮参考图片'} loading="lazy" className="max-h-[32rem] max-w-full object-contain"/>;
        const raw = <Disclosure title="完整图片节点"><Raw value={block}/></Disclosure>;
        if (message.role === 'user') return <div key={index}>
          <AttachmentThumbnail src={`data:${block.mimeType};base64,${block.data}`} name="用户图片" />{raw}
        </div>;
        return assistant ? <div key={index}>{image}{raw}</div> : <Disclosure key={index} title="图片内容">{image}{raw}</Disclosure>;
      }
      if (block.type === "toolCall") {
        const args = block.arguments;
        const command = block.name === 'bash' && args && typeof args === 'object' && 'command' in args ? args.command : null;
        return <Disclosure key={index} title={`工具调用 · ${block.name ?? "tool"}`}>
          {typeof command === 'string' ? <div className="flex min-w-0 items-start">
            <div className="min-w-0 flex-1"><Raw value={args} /></div>
            <CopyCodeButton text={command} label="复制命令" />
          </div> : <Raw value={args} />}
        </Disclosure>;
      }
      return <Disclosure key={index} title={block.type === "image" ? "图片内容" : `内容 · ${block.type}`}><Raw value={block} /></Disclosure>;
    })}
    {error !== null && <Disclosure failure title={message.stopReason === 'aborted' ? '请求已停止' : '模型请求失败'}>
      <pre className="m-0 whitespace-pre-wrap text-xs leading-5 text-zinc-600 [overflow-wrap:anywhere]">{error}</pre>
    </Disclosure>}
  </div>;
  return message.role==='user'?<UserInputPreview>{content}</UserInputPreview>:content;
});
// One observer for all historical messages; parsing Markdown waits until near the viewport.
let messageObserver: IntersectionObserver | undefined;
const pendingMessages = new Map<Element, () => void>();
const HistoricalMessage = memo(function HistoricalMessage({message}:{message:Record<string,unknown>}) {
  const anchor=useRef<HTMLDivElement>(null);
  const [mounted,setMounted]=useState(false);
  useEffect(()=>{
    const node=anchor.current;if(mounted||!node)return;
    if(typeof IntersectionObserver==='undefined'){setMounted(true);return;}
    messageObserver??=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting)pendingMessages.get(entry.target)?.();},{rootMargin:'1200px'});
    const reveal=()=>{node.dataset.historyPlaceholder='mounting';setMounted(true);};
    pendingMessages.set(node,reveal);messageObserver.observe(node);
    const entry=node.closest('[data-entry-id]');entry?.addEventListener('session-entry-reveal',reveal);
    return()=>{entry?.removeEventListener('session-entry-reveal',reveal);messageObserver?.unobserve(node);pendingMessages.delete(node);if(!pendingMessages.size){messageObserver?.disconnect();messageObserver=undefined;}};
  },[mounted]);
  return <div ref={anchor} data-history-placeholder={mounted?undefined:''} style={mounted?undefined:{minHeight:80}}>{mounted&&<MessageContent message={message}/>}</div>;
});
function splitAssistantTools(message:Record<string,unknown>|null|undefined):{message:Record<string,unknown>|null|undefined;body:Record<string,unknown>|null} {
  if(message?.role!=='assistant')return {message,body:null};
  const blocks=contentBlocks(message.content);
  if(!blocks.some(block=>block.type==='toolCall'))return {message,body:null};
  const prose=blocks.filter(block=>block.type!=='toolCall'&&block.type!=='thinking');
  const hasBody=prose.some(block=>block.type!=='text'||typeof block.text==='string'&&block.text.trim())||message.errorMessage!=null;
  return {
    body:hasBody?{...message,content:prose}:null,
    message:{...message,content:blocks.filter(block=>block.type==='toolCall'||block.type==='thinking'),errorMessage:undefined},
  };
}
const ReferenceEntry = memo(function ReferenceEntry({ entry }: { entry: SessionTree["entries"][number]["entry"] }) {
  return <div data-entry-id={entry.id}><ReferenceThumbnails content={entry.content} /><Disclosure title="本轮附件"><MessageContent message={{content:entry.content}} /><Disclosure title="完整原生节点"><Raw value={entry} /></Disclosure></Disclosure></div>;
});
function WaitingIndicator({running,metrics,tokenUsage,latestRunUsage}:{running:boolean;metrics?:SessionRunMetrics|null;tokenUsage?:SessionTokenUsage;latestRunUsage?:SessionTokenUsage|null}) {
  const [seconds,setSeconds]=useState<number|null>(null);
  useEffect(()=>{
    if(!running)return;
    const since=performance.now();
    const update=()=>setSeconds(metrics?Math.max(0,Math.floor((metrics.durationMs+performance.now()-since)/1000)):null);
    update();const timer=setInterval(update,1000);
    return()=>{clearInterval(timer);update();};
  },[running,metrics]);
  if(!running&&!metrics&&!tokenUsage&&!latestRunUsage)return null;
  const elapsed=metrics?(running?seconds:Math.floor(metrics.durationMs/1000)):null;
  const usage=metrics?.totalTokens!=null?metrics:running&&metrics?metrics:latestRunUsage??metrics;
  const tokens=usage?.totalTokens;
  const tokenLabel=tokens==null?'本轮Token不可用':`${running?'本轮已报告':'本轮消耗'} ${tokens.toLocaleString()} tokens${!running&&!usage?.complete?'（仅供参考）':''}`;
  const duration=elapsed??0;
  const time=elapsed===null?'耗时不可用':duration>=3600?`${Math.floor(duration/3600)}:${String(Math.floor(duration/60)%60).padStart(2,'0')}:${String(duration%60).padStart(2,'0')}`:`${Math.floor(duration/60)}:${String(duration%60).padStart(2,'0')}`;
  return <p className="conversation-metrics m-0 flex flex-wrap items-center gap-2 text-xs" role="status">
    {running&&<><LoaderCircle className="animate-spin" size={14} aria-hidden="true"/>正在等待</>}
    <span className="tabular-nums">{tokenLabel}</span>
    <span className="tabular-nums" aria-live="off">· {elapsed===null?'耗时不可用':`耗时 ${time}`}</span>
    {tokenUsage&&<span className="tabular-nums">· 会话累计 {tokenUsage.totalTokens==null?"不可用":`${tokenUsage.totalTokens.toLocaleString()} tokens`}{tokenUsage.complete?"":"（仅供参考）"}</span>}
  </p>;
}
const ConversationContent = memo(function ConversationContent({ tree, temporary, activeImages, steeringQueue = [], pendingText, running, runMetrics, modelSearch }: { modelSearch?: ReactNode; runMetrics?:SessionRunMetrics|null; tree: SessionTree; activeImages?: ActiveImage[]; steeringQueue?:string[]; temporary: TemporaryNode[]; pendingText: string; running: boolean; }) {
  const [expandedTools,setExpandedTools]=useState<Set<string>>(()=>new Set());
  const [expandedGroups,setExpandedGroups]=useState<Set<string>>(()=>new Set());
  const entries = useMemo(() => new Map(tree.entries.map(({ entry }) => [entry.id, entry])), [tree.entries]);
  const retries = temporary.filter(item => item.events[0]?.type === 'auto_retry_start' || item.events[0]?.type === 'auto_retry_end');
  const visibleTemporary = temporary.filter(item => (!item.entryId || !entries.has(item.entryId)) && !retries.includes(item));
  const resultToolIds=new Set([...tree.entries.map(({entry})=>entry.message),...visibleTemporary.map(temporaryMessage)]
    .flatMap(value=>{const message=value as Record<string,unknown>|null|undefined;return message?.role==='toolResult'&&typeof message.toolCallId==='string'?[message.toolCallId]:[];}));
  const settledImageCalls = useMemo(() => {
    const settled = new Set<string>();
    for (const { entry } of tree.entries) {
      const message = entry.message as Record<string, unknown> | undefined;
      const id = message?.toolCallId;
      if (message?.role !== 'toolResult' || !isImageTool(message.toolName) || typeof id !== 'string') continue;
      let parent = entry.parentId;
      while (parent) {
        const node = entries.get(parent);
        if (!node) break;
        const preceding = node.message as Record<string, unknown> | undefined;
        if (preceding?.role === 'assistant' && contentBlocks(preceding.content).some(block => block.type === 'toolCall' && block.id === id)) {
          settled.add(`${parent}:${id}`);
          break;
        }
        parent = node.parentId;
      }
    }
    return settled;
  }, [entries, tree.entries]);
  const finishedImageIds = new Set(visibleTemporary.flatMap(item => item.events.flatMap(event => {
    const payload = event.payload as { toolCallId?: string; toolName?: string } | null;
    return event.type === 'tool_execution_end' && payload?.toolCallId && isImageTool(payload.toolName) ? [payload.toolCallId] : [];
  })));
  const pendingImages = new Map(activeImages?.filter(item => !finishedImageIds.has(item.toolCallId) && !resultToolIds.has(item.toolCallId)).map(item => [item.toolCallId, item]));
  const startedImageIds = new Set(visibleTemporary.flatMap(item => item.events.flatMap(event => {
    const payload = event.payload as { toolCallId?: string; toolName?: string } | null;
    return event.type === 'tool_execution_start' && payload?.toolCallId && isImageTool(payload.toolName) ? [payload.toolCallId] : [];
  })));
  function imagesForCalls(row: Row) {
    const cards = [];
    for (const [id, name] of row.calls) {
      if (!isImageTool(name) || row.returned.has(id)) continue;
      const active = pendingImages.get(id);
      if (active) {
        pendingImages.delete(id);
        cards.push(<ImageToolProjection key={id} details={active.details} toolName={active.toolName} />);
      } else if (!finishedImageIds.has(id) && !resultToolIds.has(id) && !settledImageCalls.has(`${row.entryId}:${id}`)) {
        const call = row.imageCalls?.find(block => block.id === id);
        if (running && call && !startedImageIds.has(id) && (!row.entryId || row.entryId === tree.activeLeafId)) {
          cards.push(<ImageToolProjection key={id} details={imageToolWaiting(call.arguments, 0)} toolName={name} preparing />);
        } else if (!running && row.entryId) {
          cards.push(<div key={id} className="my-3"><ImageResultStatus title="图片结果未确认" /></div>);
        }
      }
    }
    return cards.length ? cards : undefined;
  }
  function imageProjection(value?: Record<string, unknown> | null) {
    if (!isImageTool(value?.toolName)) return;
    const details = value?.details as ImageToolDetails | undefined;
    if (details?.kind === 'conversation-image') return <ImageToolProjection details={details} toolName={value?.toolName} />;
    if (value?.isError) {
      const reason = contentBlocks(value.content).flatMap(block => block.type === 'text' && typeof block.text === 'string' ? [block.text] : []).join('\n');
      return <div className="my-3"><ImageResultStatus title={value.toolName === 'edit_image' ? '图片修改失败' : '图片生成失败'} reason={reason} /></div>;
    }
  }
  function toolDisclosure(value:Record<string,unknown>,fallbackKey:string,complete:boolean,events?:TemporaryNode['events']) {
    const key=typeof value.toolCallId==='string'?`tool:${value.toolCallId}`:fallbackKey;
    const title=`工具 · ${String(value.toolName??"tool")} · ${value.isError?"执行失败":complete?"已返回":"执行中"}`;
    return <Disclosure title={title} open={expandedTools.has(key)} onOpenChange={open=>setExpandedTools(current=>{
      if(current.has(key)===open)return current;
      const next=new Set(current);if(open)next.add(key);else next.delete(key);return next;
    })}><Raw value={value}/>{events&&<Disclosure title="完整工具事件"><Raw value={events}/></Disclosure>}</Disclosure>;
  }
  const projection = useMemo(() => referenceTreeProjection(tree), [tree]);
  type Row={input?:string;answer?:boolean;key:string;content:ReactNode;image?:ReactNode;imageCalls?:ReturnType<typeof contentBlocks>;calls:Map<string,string>;returned:Set<string>;failed:boolean;process?:boolean;entryId?:string;parentId?:string|null;runId?:string|null};
  const childCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const {entry} of tree.entries) if (entry.parentId) counts.set(entry.parentId, (counts.get(entry.parentId) ?? 0) + 1);
    return counts;
  }, [tree.entries]);
  function imageCalls(message: Record<string, unknown> | null | undefined) {
    if (message?.role !== 'assistant' || ['error', 'aborted', 'length'].includes(String(message.stopReason))) return {};
    return {
      imageCalls: contentBlocks(message.content).filter(block => block.type === 'toolCall' && isImageTool(block.name)),
    };
  }
  function activity(message:Record<string,unknown>|null|undefined,fallback:string) {
    const calls=new Map<string,string>(),returned=new Set<string>();
    // Mixed assistant messages are split before grouping so their first call is included.
    if(message?.role==='assistant'&&(contentBlocks(message.content).some(block=>block.type==='text'&&typeof block.text==='string'&&block.text.trim())||message.errorMessage!=null))return {calls,returned,failed:false};
    if(message?.role==='assistant')for(const block of contentBlocks(message.content))if(block.type==='toolCall'&&typeof block.id==='string'&&block.id)calls.set(block.id,block.name??'tool');
    if(message?.role==='toolResult'){const id=typeof message.toolCallId==='string'?message.toolCallId:fallback;calls.set(id,String(message.toolName??'tool'));returned.add(id);}
    return {calls,returned,failed:message?.role==='toolResult'&&!!message.isError};
  }
  const attemptsById = useMemo(() => retryGroups(tree, childCounts), [tree, childCounts]);
  const liveRetries = new Map<string, TemporaryNode>();
  const unlinkedRetries = retries.filter(item => {
    const group = item.afterEntryId ? attemptsById.get(item.afterEntryId) : undefined;
    if (!group) return true;
    liveRetries.set(group.nodes[0].id, item);
    return false;
  });
  const historicalRows = useMemo(() => {
    const rows: Row[] = [];
    for(const {entry} of projection.items) {
      const group = attemptsById.get(entry.id);
      if (group) {
        if (group.nodes[0].id !== entry.id) continue;
        rows.push({key:entry.id,entryId:entry.id,parentId:entry.parentId,content:null,calls:new Map(),returned:new Set(),failed:false});
        continue;
      }
      const originalMessage = entry.message as Record<string, unknown> | undefined;
      const {message,body}=splitAssistantTools(originalMessage);
      if(body)rows.push({key:`${entry.id}:body`,content:<HistoricalMessage message={body}/>,calls:new Map(),returned:new Set(),failed:false});
      const role = String(message?.role ?? entry.type), user = role === "user", tool = role === "toolResult";
      const bodyContent = <>
          {message ? tool ? toolDisclosure(message,`entry:${entry.id}`,true) : entry.type==='custom_message'||message.role==='custom'?<Disclosure title={`原生节点 · ${entry.type}`}><Raw value={entry}/></Disclosure> : <HistoricalMessage message={message} /> : isReferenceEntry(entry) ? <ReferenceEntry entry={entry} /> : <Disclosure title={`原生节点 · ${entry.type}`}><Raw value={entry} /></Disclosure>}
          {projection.attachments.get(entry.id)?.map(item => <ReferenceEntry key={item.entry.id} entry={item.entry} />)}
      </>;
      const content = <div key={entry.id} data-entry-id={entry.id} className="grid min-w-0 gap-1">
        {user ? <UserMessage>{bodyContent}</UserMessage> : <article className="grid min-w-0 gap-1">{bodyContent}</article>}
      </div>;
      rows.push({input:user ? inputExcerpt(message?.content) : undefined,answer:role==='assistant'&&contentBlocks(message?.content).some(block=>block.type==='text'&&block.text?.trim()),key:entry.id,content,image:tool ? imageProjection(message) : undefined,...activity(message,entry.id),...imageCalls(message),process:entry.type==='custom'||entry.type==='custom_message',entryId:entry.id,parentId:entry.parentId});
    }
    return rows;
  }, [projection, attemptsById, expandedTools]);
  const rows = historicalRows.map(row => {
    const group = attemptsById.get(row.key);
    return group ? { ...row, content: <RetryDetails group={group} live={liveRetries.get(row.key)} /> } : row;
  });
    if(pendingText)rows.push({input:inputExcerpt(pendingText),key:'pending-input',calls:new Map(),returned:new Set(),failed:false,content:<UserMessage><span className="text-xs text-slate-600">等待原生输入事件确认</span><UserInputPreview><div className="whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{pendingText}</div></UserInputPreview></UserMessage>});
    for(const item of visibleTemporary) {
      if(item.events.some(event=>event.type==='model_search')){rows.push({key:item.key,content:modelSearch,calls:new Map(),returned:new Set(),failed:false});continue;}
      const originalMessage = temporaryMessage(item);
      const {message,body}=splitAssistantTools(originalMessage);
      if(body)rows.push({key:`${item.key}:body`,content:<MessageContent message={body}/>,calls:new Map(),returned:new Set(),failed:false});
      if(message&&emptyAssistant(message)&&!item.events.some(event=>event.type==='message_end'))continue;
      if (message?.role === "custom" && message.customType === "user_reference_files") {rows.push({key:item.key,calls:new Map(),returned:new Set(),failed:false,content:<><ReferenceThumbnails content={message.content} /><Disclosure title="本轮附件 · 同步中"><MessageContent message={message} /><Disclosure title="完整实时事件"><Raw value={item.events} /></Disclosure></Disclosure></>});continue;}
      const toolEvents = item.events.filter(event => event.type.startsWith("tool_execution_"));
      const tool = toolEvents.length ? Object.assign({}, ...toolEvents.map(event => event.payload)) as Record<string, unknown> : null;
      if(!message&&tool&&typeof tool.toolCallId==='string'&&resultToolIds.has(tool.toolCallId))continue;
      const fallbackKey=item.entryId?`entry:${item.entryId}`:`temporary:${item.key}`;
      const hasText = contentBlocks(message?.content).some(block => block.type === "text" && typeof block.text === "string" && block.text.trim());
      const bodyContent = <>{message ? message.role==='toolResult'?toolDisclosure(message,fallbackKey,true):message.role==='custom'?<Disclosure title="原生节点 · custom"><Raw value={message}/></Disclosure>:<MessageContent message={message} /> : tool ? toolDisclosure(tool,fallbackKey,toolEvents.at(-1)?.type==='tool_execution_end',item.events) : <Disclosure title="实时事件"><Raw value={item.events} /></Disclosure>}</>;
      const content = <div key={item.key} className="grid min-w-0 gap-1">
        {message?.role === 'user' ? <UserMessage>{bodyContent}</UserMessage> : <article className="grid min-w-0 gap-1">{bodyContent}</article>}
      </div>;
      const details=activity(message,fallbackKey);
      if(!message&&tool&&typeof tool.toolCallId==='string'){details.calls.set(tool.toolCallId,String(tool.toolName??'tool'));if(toolEvents.at(-1)?.type==='tool_execution_end')details.returned.add(tool.toolCallId);details.failed=!!tool.isError;}
      let image = imageProjection(message);
      if (!message && tool && isImageTool(tool.toolName) && typeof tool.toolCallId === 'string') {
        const active = pendingImages.get(tool.toolCallId);
        if (active) {
          pendingImages.delete(tool.toolCallId);
          image = <ImageToolProjection details={active.details} toolName={active.toolName} />;
        } else if (finishedImageIds.has(tool.toolCallId)) {
          image = imageProjection({ ...tool, ...(tool.result as Record<string, unknown> | undefined) });
        }
      }
      rows.push({input:message?.role==='user' ? inputExcerpt(message.content) : undefined,answer:message?.role==='assistant'&&hasText,key:item.key,content,image,...details,...imageCalls(message),process:message?.role==='custom',entryId:item.entryId??undefined,runId:item.events.find(event=>event.runId)?.runId});
    }
    // Preserve receive order through temporary-to-persisted identity transitions.
    const displayKeys=new Set(rows.map(row=>row.key));
    const anchoredEvents=new Map<string,string|null>();
    for(const item of visibleTemporary){
      if(item.afterEntryId===undefined)continue;
      const bodyKey=`${item.key}:body`;
      // A mixed reply has two display rows, but only one native identity.
      // Anchor both together; otherwise the prose remains at the timeline tail.
      const hasBody=displayKeys.has(bodyKey);
      if(hasBody)anchoredEvents.set(bodyKey,item.afterEntryId);
      anchoredEvents.set(item.key,hasBody?bodyKey:item.afterEntryId);
    }
    const anchoredRows=new Map<string|null,Row[]>();
    const rowKeys=new Set(rows.flatMap(row=>[row.key,...(row.entryId?[row.entryId]:[])]));
    const temporaryByKey=new Map(temporary.map(item=>[item.key,item]));
    const resolveAnchor=(initial:string|null)=>{
      let anchor=initial;const visited=new Set<string>();
      while(anchor!==null&&!rowKeys.has(anchor)){
        if(visited.has(anchor))return null;visited.add(anchor);
        const node=temporaryByKey.get(anchor);
        anchor=node?.entryId&&rowKeys.has(node.entryId)?node.entryId:node?.afterEntryId??entries.get(anchor)?.parentId??null;
      }
      return anchor;
    };
    const timelineRows=rows.filter(row=>{
      if(!anchoredEvents.has(row.key))return true;
      const anchor=resolveAnchor(anchoredEvents.get(row.key)!);
      const bucket=anchoredRows.get(anchor)??[];bucket.push(row);anchoredRows.set(anchor,bucket);return false;
    });
    const orderedRows:Row[]=[],placed=new Set<string>();
    function appendAnchored(anchor:string|null){const bucket=anchoredRows.get(anchor);anchoredRows.delete(anchor);for(const row of bucket??[]){if(placed.has(row.key))continue;placed.add(row.key);orderedRows.push(row);appendAnchored(row.key);}}
    appendAnchored(null);
    for(const row of timelineRows){orderedRows.push(row);appendAnchored(row.key);if(row.entryId&&row.entryId!==row.key)appendAnchored(row.entryId);}
    for(const anchor of [...anchoredRows.keys()])appendAnchored(anchor);
    // Search metadata can arrive after streamed text; bind it to the response, not arrival time.
    for(const item of visibleTemporary){
      if(!item.beforeEntryId)continue;
      const source=orderedRows.findIndex(row=>row.key===item.key);
      if(source<0)continue;
      const target=orderedRows.findIndex(row=>row.key===item.beforeEntryId||row.entryId===item.beforeEntryId||row.key===`${item.beforeEntryId}:body`);
      if(target<0||source===target)continue;
      const [row]=orderedRows.splice(source,1);
      orderedRows.splice(target-(source<target?1:0),0,row);
    }
    const groups:Array<{rows:Row[];calls:Map<string,string>;returned:Set<string>;failed:boolean}>=[];
    for(const item of orderedRows){
      const row = item.image ? item : { ...item, image: imagesForCalls(item) };
      const previous=groups.at(-1),last=previous?.rows.at(-1);
      const continuous=previous&&last&&(last.calls.size>0||last.process)&&(row.calls.size>0||row.process);
      const sameBranch=!(last?.entryId&&row.parentId!==undefined)||row.parentId===last.entryId;
      const beforeFork=last?.entryId&&(childCounts.get(last.entryId)??0)>1;
      const sameRun=!last?.runId||!row.runId||last.runId===row.runId;
      if(continuous&&sameBranch&&!beforeFork&&sameRun){previous.rows.push(row);for(const [id,name] of row.calls)previous.calls.set(id,name);for(const id of row.returned)previous.returned.add(id);previous.failed ||= row.failed;}
      else groups.push({rows:[row],calls:new Map(row.calls),returned:new Set(row.returned),failed:row.failed});
    }
  // A call and its result can start separate groups across branch or message boundaries.
  // Call IDs identify tool activity, not a unique group in the complete tree.
  const toolGroupOccurrences=new Map<string,number>();

  return <section data-conversation-rows="" className="flex min-w-0 flex-col gap-2" aria-label="Pi Session Tree 对话流">
    {/* Keep row keys at one level when an attachment moves into its user message. */}
    {groups.flatMap(group=>{
      if(group.calls.size===0)return group.rows.map(row=><div className="min-w-0" data-overview-input={row.input} style={{contentVisibility:'auto',containIntrinsicSize:'auto 80px'}} key={row.key}>{row.content}{row.image}</div>);
      const firstCall=group.calls.keys().next().value!;
      const occurrence=toolGroupOccurrences.get(firstCall)??0;
      toolGroupOccurrences.set(firstCall,occurrence+1);
      const key=JSON.stringify(['tools',firstCall,occurrence]),names=[...new Set(group.calls.values())],pending=[...group.calls.keys()].some(id=>!group.returned.has(id));
      const title=`工具调用 · ${group.calls.size} 次 · ${names.slice(0,3).join('、')}${names.length>3?' 等':''}${group.failed?' · 有失败':''}${pending&&running&&group===groups.at(-1)?' · 执行中':''}`;
      const hasImages = group.rows.some(row => row.image);
      return <div key={key} className="min-w-0" style={hasImages ? undefined : {contentVisibility:'auto',containIntrinsicSize:'auto 24px'}}>
        {group.rows.map(row => row.image && <div key={row.key}>{row.image}</div>)}
        <Disclosure entryIds={group.rows.flatMap(row=>row.entryId?[row.entryId]:[])} title={title} open={expandedGroups.has(key)} onOpenChange={open=>setExpandedGroups(current=>{if(current.has(key)===open)return current;const next=new Set(current);if(open)next.add(key);else next.delete(key);return next;})}>{group.rows.map(row=><div className="min-w-0" key={row.key}>{row.content}</div>)}</Disclosure>
      </div>;
    })}
    {[...pendingImages.values()].map(item => <ImageToolProjection key={item.toolCallId} details={item.details} toolName={item.toolName} />)}
    {steeringQueue.map((text,index)=><UserMessage key={index}><span className="block text-xs text-slate-600">纠正待处理</span><UserInputPreview><div className="whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{text}</div></UserInputPreview></UserMessage>)}
    {unlinkedRetries.map(item => <RetryDetails key={item.key} live={item} />)}
    <WaitingIndicator running={running} metrics={runMetrics} tokenUsage={tree.tokenUsage} latestRunUsage={tree.latestRunUsage}/>
  </section>;
});

export const Conversation = memo(function Conversation(props: Parameters<typeof ConversationContent>[0]) {
  const deferred = useDeferredValue(props);
  // Commit the first tree before revealing the viewport. Keep live updates deferred.
  const initial = !deferred.tree.entries.length && props.tree.entries.length > 0;
  return <ConversationContent {...(initial ? props : deferred)} />;
});
