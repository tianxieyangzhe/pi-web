import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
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
const MessageContent = memo(function MessageContent({ message, textOnly = false }: { message: Record<string, unknown>; textOnly?: boolean }) {
  if(emptyAssistant(message))return <Disclosure title="该回复节点没有正文"><Raw value={message}/></Disclosure>;
  const error = message.errorMessage == null ? null : String(message.errorMessage);
  const content = <div className="grid min-w-0 gap-1 text-sm leading-6 text-zinc-800 [overflow-wrap:anywhere]">
    {contentBlocks(message.content).filter(block => !textOnly || block.type === "text").map((block, index) => {
      if (block.type === "text") return <Response key={index} className="gap-2! leading-6" showImages={message.role === 'assistant'}>{block.text ?? ""}</Response>;
      if (block.type === "thinking") return <Disclosure key={index} title="Thinking">
        <div className="whitespace-pre-wrap text-[10px] leading-4">{typeof block.thinking === "string" && block.thinking.trim() ? block.thinking : "该节点未包含可显示的思考正文。"}</div>
        <Disclosure title="完整原始思考节点"><Raw value={block} /></Disclosure>
      </Disclosure>;
      if (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string" && ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(block.mimeType)) {
        const assistant = message.role === 'assistant';
        const image = <img src={`data:${block.mimeType};base64,${block.data}`} alt={assistant ? '回答图片' : '本轮参考图片'} loading="lazy" className="max-h-[32rem] max-w-full object-contain"/>;
        const raw = <Disclosure title="完整图片节点"><Raw value={block}/></Disclosure>;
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
const HistoricalMessage = memo(function HistoricalMessage({message,textOnly=false}:{message:Record<string,unknown>;textOnly?:boolean}) {
  const anchor=useRef<HTMLDivElement>(null);
  const [mounted,setMounted]=useState(false);
  useEffect(()=>{
    const node=anchor.current;if(mounted||!node)return;
    if(typeof IntersectionObserver==='undefined'){setMounted(true);return;}
    messageObserver??=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting)pendingMessages.get(entry.target)?.();},{rootMargin:'1200px'});
    const reveal=()=>setMounted(true);
    pendingMessages.set(node,reveal);messageObserver.observe(node);
    const entry=node.closest('[data-entry-id]');entry?.addEventListener('session-entry-reveal',reveal);
    return()=>{entry?.removeEventListener('session-entry-reveal',reveal);messageObserver?.unobserve(node);pendingMessages.delete(node);if(!pendingMessages.size){messageObserver?.disconnect();messageObserver=undefined;}};
  },[mounted]);
  return <div ref={anchor} style={mounted?undefined:{minHeight:80}}>{mounted&&<MessageContent message={message} textOnly={textOnly}/>}</div>;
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
function ReferenceEntry({ entry }: { entry: SessionTree["entries"][number]["entry"] }) {
  return <div data-entry-id={entry.id}><Disclosure title="本轮附件"><MessageContent message={{content:entry.content}} /><Disclosure title="完整原生节点"><Raw value={entry} /></Disclosure></Disclosure></div>;
}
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
  return <p className="m-0 flex flex-wrap items-center gap-2 py-1 text-xs text-zinc-500" role="status">
    {running&&<><LoaderCircle className="animate-spin" size={14} aria-hidden="true"/>正在等待</>}
    <span className="tabular-nums">{tokenLabel}</span>
    <span className="tabular-nums" aria-live="off">· {elapsed===null?'耗时不可用':`耗时 ${time}`}</span>
    {tokenUsage&&<span className="tabular-nums">· 会话累计 {tokenUsage.totalTokens==null?"不可用":`${tokenUsage.totalTokens.toLocaleString()} tokens`}{tokenUsage.complete?"":"（仅供参考）"}</span>}
  </p>;
}
const ConversationContent = memo(function ConversationContent({ tree, temporary, steeringQueue = [], pendingText, running, runMetrics, modelSearch, afterTurns, imageDiscussion }: { modelSearch?: ReactNode; imageDiscussion?: boolean; runMetrics?:SessionRunMetrics|null; tree: SessionTree; steeringQueue?:string[]; temporary: TemporaryNode[]; pendingText: string; running: boolean; afterTurns?: Map<string, ReactNode> }) {
  const [expandedTools,setExpandedTools]=useState<Set<string>>(()=>new Set());
  const [expandedGroups,setExpandedGroups]=useState<Set<string>>(()=>new Set());
  const entries = useMemo(() => new Map(tree.entries.map(({ entry }) => [entry.id, entry])), [tree.entries]);
  const finalImageReplies = new Set<string>();
  const imageIntents = new Map<string, string>();
  if (imageDiscussion) for (const { entry } of tree.entries) {
    if (entry.type !== "custom" || entry.customType !== "image-command-completed") continue;
    const data = entry.data as { assistantEntryId?: string; structuredPlan?: boolean } | undefined;
    if (data?.structuredPlan && data.assistantEntryId) {
      const reply = entries.get(data.assistantEntryId);
      const message = reply?.message as Record<string, unknown> | undefined;
      try {
        const result = JSON.parse(contentBlocks(message?.content).filter(block => block.type === "text").map(block => block.text ?? "").join(""));
        const replyText = result.action === "discuss" || result.action === "execute" ? result.reply : result.intent;
        if (typeof replyText === "string" && replyText.trim()) {
          finalImageReplies.add(data.assistantEntryId);
          imageIntents.set(data.assistantEntryId, replyText);
        }
      } catch { /* Invalid planning text remains available in the original node. */ }
      continue;
    }
    let reply = entries.get(data?.assistantEntryId ?? entry.parentId ?? "");
    while (reply) {
      const message = reply.message as { role?: string; stopReason?: string } | undefined;
      if (message?.role === "assistant") {
        if (message.stopReason === "stop") finalImageReplies.add(reply.id);
        break;
      }
      if (data?.assistantEntryId || message?.role === "user" || reply.customType === "image-command") break;
      reply = entries.get(reply.parentId ?? "");
    }
  }

  const retries = temporary.filter(item => item.events[0]?.type === 'auto_retry_start' || item.events[0]?.type === 'auto_retry_end');
  const visibleTemporary = temporary.filter(item => (!item.entryId || !entries.has(item.entryId)) && !retries.includes(item));
  const resultToolIds=new Set([...tree.entries.map(({entry})=>entry.message),...visibleTemporary.map(temporaryMessage)]
    .flatMap(value=>{const message=value as Record<string,unknown>|null|undefined;return message?.role==='toolResult'&&typeof message.toolCallId==='string'?[message.toolCallId]:[];}));
  function toolDisclosure(value:Record<string,unknown>,fallbackKey:string,complete:boolean,events?:TemporaryNode['events']) {
    const key=typeof value.toolCallId==='string'?`tool:${value.toolCallId}`:fallbackKey;
    const title=`工具 · ${String(value.toolName??"tool")} · ${value.isError?"执行失败":complete?"已返回":"执行中"}`;
    return <Disclosure title={title} open={expandedTools.has(key)} onOpenChange={open=>setExpandedTools(current=>{
      if(current.has(key)===open)return current;
      const next=new Set(current);if(open)next.add(key);else next.delete(key);return next;
    })}><Raw value={value}/>{events&&<Disclosure title="完整工具事件"><Raw value={events}/></Disclosure>}</Disclosure>;
  }
  const projection = useMemo(() => referenceTreeProjection(tree), [tree]);
  type Row={user?:boolean;answer?:boolean;key:string;content:ReactNode;calls:Map<string,string>;returned:Set<string>;failed:boolean;process?:boolean;entryId?:string;parentId?:string|null;runId?:string|null};
  const childCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const {entry} of tree.entries) if (entry.parentId) counts.set(entry.parentId, (counts.get(entry.parentId) ?? 0) + 1);
    return counts;
  }, [tree.entries]);
  function activity(message:Record<string,unknown>|null|undefined,fallback:string) {
    const calls=new Map<string,string>(),returned=new Set<string>();
    // Mixed assistant messages are split before grouping so their first call is included.
    if(message?.role==='assistant'&&(contentBlocks(message.content).some(block=>block.type==='text'&&typeof block.text==='string'&&block.text.trim())||message.errorMessage!=null))return {calls,returned,failed:false};
    if(message?.role==='assistant')for(const block of contentBlocks(message.content))if(block.type==='toolCall'&&typeof block.id==='string'&&block.id)calls.set(block.id,block.name??'tool');
    if(message?.role==='toolResult'){const id=typeof message.toolCallId==='string'?message.toolCallId:fallback;calls.set(id,String(message.toolName??'tool'));returned.add(id);}
    return {calls,returned,failed:message?.role==='toolResult'&&!!message.isError};
  }
  const attemptsById = useMemo(() => imageDiscussion ? undefined : retryGroups(tree, childCounts), [imageDiscussion, tree, childCounts]);
  const liveRetries = new Map<string, TemporaryNode>();
  const unlinkedRetries = retries.filter(item => {
    const group = item.afterEntryId ? attemptsById?.get(item.afterEntryId) : undefined;
    if (!group) return true;
    liveRetries.set(group.nodes[0].id, item);
    return false;
  });
  const historicalRows = useMemo(() => {
    const rows: Row[] = [];
    for(const {entry} of projection.items) {
      const group = attemptsById?.get(entry.id);
      if (group) {
        if (group.nodes[0].id !== entry.id) continue;
        rows.push({key:entry.id,entryId:entry.id,parentId:entry.parentId,content:null,calls:new Map(),returned:new Set(),failed:false});
        continue;
      }
      const originalMessage = entry.message as Record<string, unknown> | undefined;
      const {message,body}=imageDiscussion?{message:originalMessage,body:null}:splitAssistantTools(originalMessage);
      if(body)rows.push({key:`${entry.id}:body`,content:<HistoricalMessage message={body}/>,calls:new Map(),returned:new Set(),failed:false});
      const role = String(message?.role ?? entry.type), user = role === "user", tool = role === "toolResult";
      const textOnly = !!imageDiscussion && user;
      const hasText = contentBlocks(message?.content).some(block => block.type === "text" && typeof block.text === "string" && block.text.trim());
      const content=<div key={entry.id} data-entry-id={entry.id} className="grid min-w-0 gap-1">
        {(!textOnly || hasText) && <article className={`grid min-w-0 gap-1 ${user ? "ml-auto w-3/4 rounded-lg bg-sky-100 px-3 py-2 text-left" : "p-0"}`}>
          {imageIntents.has(entry.id) ? <><Response>{imageIntents.get(entry.id) ?? ""}</Response><Disclosure title="完整模型回复"><MessageContent message={message!} /></Disclosure></> : message ? tool ? toolDisclosure(message,`entry:${entry.id}`,true) : entry.type==='custom_message'||message.role==='custom'?<Disclosure title={`原生节点 · ${entry.type}`}><Raw value={entry}/></Disclosure> : <HistoricalMessage message={message} textOnly={textOnly} /> : isReferenceEntry(entry) ? <ReferenceEntry entry={entry} /> : <Disclosure title={`原生节点 · ${entry.type}`}><Raw value={entry} /></Disclosure>}
          {!textOnly && projection.attachments.get(entry.id)?.map(item => <ReferenceEntry key={item.entry.id} entry={item.entry} />)}
        </article>}
        {textOnly && <Disclosure title="完整用户原始记录"><Raw value={entry} />{projection.attachments.get(entry.id)?.map(item => <Raw key={item.entry.id} value={item.entry} />)}</Disclosure>}
        {afterTurns?.get(entry.id)}
      </div>;
      const collapsed = imageDiscussion && !user && !finalImageReplies.has(entry.id);
      rows.push({user:role==='user',answer:role==='assistant'&&contentBlocks(message?.content).some(block=>block.type==='text'&&block.text?.trim()),key:entry.id,content:collapsed ? <Disclosure title={tool ? "工具过程" : role === "assistant" ? "模型过程" : `过程 · ${role}`}><Raw value={entry} /></Disclosure> : content,...activity(message,entry.id),process:entry.type==='custom'||entry.type==='custom_message',entryId:entry.id,parentId:entry.parentId});
    }
    return rows;
  }, [projection, attemptsById, imageDiscussion, expandedTools, afterTurns]);
  const rows = historicalRows.map(row => {
    const group = attemptsById?.get(row.key);
    return group ? { ...row, content: <RetryDetails group={group} live={liveRetries.get(row.key)} /> } : row;
  });
    if(pendingText)rows.push({key:'pending-input',calls:new Map(),returned:new Set(),failed:false,content:<article className="ml-auto grid w-3/4 min-w-0 gap-1 rounded-lg bg-sky-100 px-3 py-2 text-left"><span className="text-[11px] text-zinc-500">你 · 等待原生输入事件确认</span><UserInputPreview><div className="whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{pendingText}</div></UserInputPreview></article>});
    for(const item of visibleTemporary) {
      if(item.events.some(event=>event.type==='model_search')){rows.push({key:item.key,content:modelSearch,calls:new Map(),returned:new Set(),failed:false});continue;}
      const originalMessage = temporaryMessage(item);
      const {message,body}=imageDiscussion?{message:originalMessage,body:null}:splitAssistantTools(originalMessage);
      if(body)rows.push({key:`${item.key}:body`,content:<MessageContent message={body}/>,calls:new Map(),returned:new Set(),failed:false});
      if(message&&emptyAssistant(message)&&!item.events.some(event=>event.type==='message_end'))continue;
      if (message?.role === "custom" && message.customType === "user_reference_files") {rows.push({key:item.key,calls:new Map(),returned:new Set(),failed:false,content:<Disclosure key={item.key} title="本轮附件 · 同步中">{!imageDiscussion && <MessageContent message={message} />}<Disclosure title="完整实时事件"><Raw value={item.events} /></Disclosure></Disclosure>});continue;}
      const toolEvents = item.events.filter(event => event.type.startsWith("tool_execution_"));
      const tool = toolEvents.length ? Object.assign({}, ...toolEvents.map(event => event.payload)) as Record<string, unknown> : null;
      if(!message&&tool&&typeof tool.toolCallId==='string'&&resultToolIds.has(tool.toolCallId))continue;
      const fallbackKey=item.entryId?`entry:${item.entryId}`:`temporary:${item.key}`;
      const textOnly = !!imageDiscussion && message?.role === "user";
      const hasText = contentBlocks(message?.content).some(block => block.type === "text" && typeof block.text === "string" && block.text.trim());
      const content=<div key={item.key} className="grid min-w-0 gap-1">
        {(!textOnly || hasText) && <article className={`grid min-w-0 gap-1 ${message?.role==='user'?'ml-auto w-3/4 rounded-lg bg-sky-100 px-3 py-2 text-left':''}`}>{message ? message.role==='toolResult'?toolDisclosure(message,fallbackKey,true):message.role==='custom'?<Disclosure title="原生节点 · custom"><Raw value={message}/></Disclosure>:<MessageContent message={message} textOnly={textOnly} /> : tool ? toolDisclosure(tool,fallbackKey,toolEvents.at(-1)?.type==='tool_execution_end',item.events) : <Disclosure title="实时事件"><Raw value={item.events} /></Disclosure>}</article>}
        {textOnly && <Disclosure title="完整用户原始记录"><Raw value={item.events} /></Disclosure>}
      </div>;
      const details=activity(message,fallbackKey);
      if(!message&&tool&&typeof tool.toolCallId==='string'){details.calls.set(tool.toolCallId,String(tool.toolName??'tool'));if(toolEvents.at(-1)?.type==='tool_execution_end')details.returned.add(tool.toolCallId);details.failed=!!tool.isError;}
      rows.push({user:message?.role==='user',answer:message?.role==='assistant'&&hasText,key:item.key,content,...details,process:message?.role==='custom',entryId:item.entryId??undefined,runId:item.events.find(event=>event.runId)?.runId});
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
    for(const row of orderedRows){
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

  return <section className="flex min-w-0 flex-col gap-1" aria-label="Pi Session Tree 对话流">
    {groups.map(group=>{
      if(group.calls.size===0)return group.rows.map(row=><div className="min-w-0" style={{contentVisibility:'auto',containIntrinsicSize:'auto 80px'}} key={row.key}>{row.content}</div>);
      const firstCall=group.calls.keys().next().value!;
      const occurrence=toolGroupOccurrences.get(firstCall)??0;
      toolGroupOccurrences.set(firstCall,occurrence+1);
      const key=JSON.stringify(['tools',firstCall,occurrence]),names=[...new Set(group.calls.values())],pending=[...group.calls.keys()].some(id=>!group.returned.has(id));
      const title=`工具调用 · ${group.calls.size} 次 · ${names.slice(0,3).join('、')}${names.length>3?' 等':''}${group.failed?' · 有失败':''}${pending&&running&&group===groups.at(-1)?' · 执行中':''}`;
      return <div key={key} style={{contentVisibility:'auto',containIntrinsicSize:'auto 24px'}}><Disclosure entryIds={group.rows.flatMap(row=>row.entryId?[row.entryId]:[])} title={title} open={expandedGroups.has(key)} onOpenChange={open=>setExpandedGroups(current=>{if(current.has(key)===open)return current;const next=new Set(current);if(open)next.add(key);else next.delete(key);return next;})}>{group.rows.map(row=><div className="min-w-0" key={row.key}>{row.content}</div>)}</Disclosure></div>;
    })}
    {steeringQueue.map((text,index)=><article key={index} className="ml-auto w-3/4 rounded-lg bg-sky-100 px-3 py-2"><span className="text-[11px] text-zinc-500">纠正 · 等待 Pi 消费</span><UserInputPreview><div className="whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{text}</div></UserInputPreview></article>)}
    {unlinkedRetries.map(item => <RetryDetails key={item.key} live={item} />)}
    {!imageDiscussion && <WaitingIndicator running={running} metrics={runMetrics} tokenUsage={tree.tokenUsage} latestRunUsage={tree.latestRunUsage}/>}
  </section>;
});

export const Conversation = memo(function Conversation(props: Parameters<typeof ConversationContent>[0]) {
  const deferred = useDeferredValue(props);
  return <ConversationContent {...deferred} />;
});
