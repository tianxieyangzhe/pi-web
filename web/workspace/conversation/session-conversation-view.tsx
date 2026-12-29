import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isLocalFileLink } from './file-link';
import { MessagesSquare } from 'lucide-react';
import type { MessageReference } from '../../../src/domain/message-references';
import { Conversation, Disclosure } from './project-session/conversation';
import { ConversationOverview } from './conversation-overview';
import { ErrorToast } from './error-toast';
import { PromptInput, type ConversationInputHandle } from './prompt-input';
import { AttachmentPreviews, ConversationImages, TextPreviewDialog } from './conversation-images';
import { ImagePreviewDialog, type ImagePreview } from '../../components/preview-dialog';
import { api } from '../../api/client';
import { useIdentity } from '../../auth/login-gate';
import type { useSessionTree } from './use-session-tree';
export type ConversationController = Pick<ReturnType<typeof useSessionTree>,'imageActivity'|'tree'|'temporary'|'modelSearch'|'steeringQueue'|'runMetrics'|'pendingText'|'running'|'ready'|'error'|'retryOpen'|'connection'|'contextFiles'|'addContextFiles'|'removeContextFile'|'leaseId'|'eventRevision'|'assistantRevision'|'modelRevision'|'operationPending'|'runOperation'> & {
  sessionId:string|null;stopping:boolean;compacting:boolean;
  send:(text:string,references?:MessageReference[],webSearch?:boolean,toolSearch?:boolean,tools?:import("../../../src/domain/tool-options").ToolOptions)=>Promise<void>;
  interrupt:()=>Promise<void>;end:()=>Promise<void>;
};
export function SessionConversationView({scrollRevision=0,allowedActions,onOpenFileLink,title,label='项目会话',purpose,session,blockedReason,header,assistantProjectId,assistantWorkspaceId}:{assistantProjectId?:string;assistantWorkspaceId?:string;scrollRevision?:number;allowedActions?:import('../../../src/domain/session-tools').SessionActions;onOpenFileLink?:(href:string)=>void;title:string;label?:string;purpose?:string;session:ConversationController;blockedReason?:string;header?:import('react').ReactNode}) {
  const canReferenceResources = useIdentity()?.user?.name === 'admin';
  const sessionBase=session.sessionId?(assistantWorkspaceId?`/api/workspaces/${encodeURIComponent(assistantWorkspaceId)}/sessions/${encodeURIComponent(session.sessionId)}`:assistantProjectId?`/api/projects/${encodeURIComponent(assistantProjectId)}/sessions/${encodeURIComponent(session.sessionId)}`:null):null;
  const assistantBase = canReferenceResources ? sessionBase : null;
  const [assistantLabel,setAssistantLabel]=useState<{base:string;name:string}|null>(null);
  const assistantReadVersion=useRef(0);
  useEffect(()=>{
    if(!assistantBase||session.connection!=='open')return;
    const controller=new AbortController(),version=++assistantReadVersion.current;
    const timer=setTimeout(()=>{void api.getSessionAssistant(assistantBase,controller.signal).then(view=>{
      if(!controller.signal.aborted&&version===assistantReadVersion.current)setAssistantLabel({base:assistantBase,name:view.name});
    }).catch(()=>{});},0);
    return()=>{clearTimeout(timer);controller.abort();};
  },[assistantBase,session.connection,session.assistantRevision]);
  const searchStatus = useMemo(() => {
    const calls = new Map<string, string>();
    for (const event of session.modelSearch) {
      if (event.api !== 'openai-responses') continue;
      const data = event.data as { type?: string; item_id?: string; output_index?: number; item?: { id?: string; status?: string } };
      const id = data.item_id ?? data.item?.id ?? (data.output_index !== undefined ? String(data.output_index) : undefined);
      if (!id) continue;
      const phase = data.type?.split('.').at(-1);
      const state = data.item?.status ?? phase;
      if (state === 'completed' || state === 'failed') calls.set(id, state);
      else if (state === 'in_progress' || state === 'searching' || phase === 'added') calls.set(id, 'running');
    }
    if ([...calls.values()].includes('running')) return session.running ? '执行中' : '搜索状态未确认';
    if ([...calls.values()].includes('failed')) return '搜索调用失败';
    if (calls.size > 0 && [...calls.values()].every(state => state === 'completed')) return '搜索已完成';
    return '已收到搜索事件/来源';
  }, [session.modelSearch, session.running]);
  const conversationInput = useRef<ConversationInputHandle>(null);
  const [preview, setPreview] = useState<(ImagePreview & { base: string | null }) | null>(null);
  const [textPreview, setTextPreview] = useState<{ name: string; text: string } | null>(null);
  function closePreview() {
    setPreview(null);
    setTextPreview(null);
    conversationInput.current?.focus();
  }
  const imageLocked = !!session.imageActivity;
  const previews = useMemo(() => ({
    sessionBase,
    preview: (image: ImagePreview) => setPreview({ ...image, base: sessionBase }),
  }), [sessionBase]);
  const imageActions = useMemo(() => ({
    ...previews,
    locked: imageLocked || session.running || !session.ready,
    previewText: (file: { name: string; text: string }) => setTextPreview(file),
    attach: (file: import('../../../src/domain/conversation-images').SessionImageReference) => conversationInput.current?.addImage(file),
  }), [previews, imageLocked, session.running, session.ready]);
  const viewport = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null), following = useRef(true);
  const lastTop = useRef(0);
  const resumeFollowing = useCallback(() => {
    const node = viewport.current;
    if (!node) return;
    following.current = true;
    node.scrollTop = node.scrollHeight;
    lastTop.current = node.scrollTop;
  }, []);
  useLayoutEffect(resumeFollowing, [session.sessionId, scrollRevision, session.modelRevision, resumeFollowing]);
  useLayoutEffect(() => {
    const node = viewport.current, body = content.current;
    if (!node || !body) return;
    const onScroll = () => {
      const top = node.scrollTop;
      // A queued scroll event can arrive after a new message has increased scrollHeight.
      const gap = node.scrollHeight - node.clientHeight - top;
      if (gap <= 1 || (top > lastTop.current && gap <= 32)) following.current = true;
      else if (top < lastTop.current && gap > 32) following.current = false;
      lastTop.current = top;
    };
    const pauseForEntry = () => { following.current = false; };
    node.addEventListener('scroll', onScroll);
    node.addEventListener('session-entry-reveal', pauseForEntry, true);
    // Observe the committed deferred content and the space left by the composer.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (following.current) resumeFollowing();
    });
    observer?.observe(body);
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      node.removeEventListener('scroll', onScroll);
      node.removeEventListener('session-entry-reveal', pauseForEntry, true);
    };
  }, [resumeFollowing]);
  useEffect(() => {
    const body = content.current;
    if (!body) return;
    const doc = body.ownerDocument;
    let press: { x: number; y: number } | null = null;
    function plainClick(event: MouseEvent) {
      return event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey
        && event.target instanceof Element && !event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])');
    }
    const start = (event: MouseEvent) => {
      press = plainClick(event) && event.detail <= 1 ? { x: event.clientX, y: event.clientY } : null;
    };
    // A drag can also fire click, even if the pointer returns to the starting point.
    const track = (event: MouseEvent) => {
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 3) press = null;
    };
    const finish = (event: MouseEvent) => {
      track(event);
      if (!press) return;
      press = null;
      if (event.detail !== 1 || !plainClick(event)) return;
      const selection = doc.getSelection();
      if (!selection || selection.isCollapsed) return;
      for (let i = selection.rangeCount - 1; i >= 0; i--) {
        const range = selection.getRangeAt(i);
        if (!range.intersectsNode(body)) continue;
        if (selection.rangeCount === 1) selection.removeAllRanges();
        else selection.removeRange(range);
      }
    };
    doc.addEventListener('mousedown', start, true);
    doc.addEventListener('mousemove', track, true);
    doc.addEventListener('click', finish, true);
    return () => {
      doc.removeEventListener('mousedown', start, true);
      doc.removeEventListener('mousemove', track, true);
      doc.removeEventListener('click', finish, true);
    };
  }, [session.sessionId]);
  function openLink(event: React.MouseEvent<HTMLDivElement>) {
    const link = (event.target as Element).closest('a');
    const href = link?.getAttribute('href');
    if (!link || !href || !isLocalFileLink(href)) return;
    event.preventDefault();
    onOpenFileLink?.(href);
  }
  function acceptsTransfer(event: import('react').SyntheticEvent<HTMLElement>) {
    const target = event.target;
    return !event.defaultPrevented && target instanceof Element && event.currentTarget.contains(target)
      && !target.closest('input,textarea,select,dialog,[role="dialog"]');
  }
  return <AttachmentPreviews.Provider value={previews}><ConversationImages.Provider value={imageActions}><main className="surface conversation-surface" tabIndex={-1}
    onDragOver={event => { if (acceptsTransfer(event)) conversationInput.current?.onDragOver(event); }}
    onDrop={event => { if (acceptsTransfer(event)) conversationInput.current?.onDrop(event); }}
    onPaste={event => {
      if (acceptsTransfer(event) && !(event.target as Element).closest('[contenteditable]')) {
        conversationInput.current?.onPaste(event);
      }
    }}>
    <header className="conversation-header conversation-gutters shrink-0 py-4">
      <div className="conversation-column">
        <span className="sr-only">{label}</span>{header}
        <h1 className="m-0 text-xl font-semibold tracking-tight">{title}</h1>
        {purpose && <p className="mt-1 text-sm text-slate-600">{purpose}</p>}
      </div>
    </header>
    <div ref={viewport} className="conversation-viewport conversation-gutters min-h-0 flex-1 overflow-auto [scrollbar-gutter:stable_both-edges]">
      <ConversationOverview key={sessionBase} viewport={viewport} content={content} />
      <div ref={content} className="conversation-column pt-7 pb-6" onClick={openLink}>{session.ready&&session.tree.entries.length===0&&!session.pendingText&&<div className="empty-state"><MessagesSquare size={28}/><h2>会话准备就绪</h2><p>输入任务后在此会话中执行。</p></div>}<Conversation key={session.sessionId} tree={session.tree} activeImages={session.imageActivity?.active} steeringQueue={session.steeringQueue} temporary={session.temporary} pendingText={session.pendingText} running={session.running} runMetrics={session.runMetrics} modelSearch={session.modelSearch.length>0?<Disclosure title={`模型内置搜索 · ${searchStatus}`}>{session.modelSearch.map((event,index)=>{const data=event.data as {type?:string;item?:{action?:{type?:string}}};const state=data.type?.split('.').at(-1);const label=state==='searching'?'正在搜索':state==='in_progress'?'搜索进行中':state==='completed'?'搜索调用完成':data.item?.action?.type==='open_page'?'读取网页':data.item?.action?.type==='find_in_page'?'页内查找':data.item?.action?.type==='search'?'搜索':event.api.startsWith('google-')?'返回搜索来源':'搜索调用';return <Disclosure key={index} title={`${label} · ${event.receivedAt}`}><pre className="m-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-4 text-zinc-400">{JSON.stringify(event.data,null,2)}</pre></Disclosure>;})}</Disclosure>:undefined}/><ErrorToast message={session.error} onRetry={session.retryOpen}/></div></div>
    <footer className="conversation-dock conversation-gutters shrink-0 pt-3 pb-5"><PromptInput conversationInput={conversationInput} runOperation={session.runOperation} assistantName={assistantLabel?.base===assistantBase?assistantLabel.name:undefined} onSelectAssistant={assistantBase&&session.leaseId?async(id,signal)=>session.runOperation(async()=>{++assistantReadVersion.current;const view=await api.selectSessionAssistant(assistantBase,id,session.leaseId!,signal);if(!signal.aborted){++assistantReadVersion.current;setAssistantLabel({base:assistantBase,name:view.name});}}):undefined} assistantProjectId={assistantProjectId} assistantWorkspaceId={assistantWorkspaceId} key={session.sessionId} contextFiles={session.contextFiles} onRemoveContextFile={session.removeContextFile} tree={session.tree} sessionBase={sessionBase} draftKey={`session:${session.sessionId}`} placeholder="输入消息…" running={session.running} stopping={session.stopping} imageLocked={imageLocked} blocked={imageLocked||session.operationPending||!session.ready||session.compacting||session.stopping||!!blockedReason||(session.running?allowedActions?.steer?.allowed===false:allowedActions?.send.allowed===false)} blockedReason={imageLocked?'正在处理图片，当前会话已锁定':session.connection!=='open'?'会话已关闭':!session.ready?'模型或连接暂不可用，请查看会话设置':session.compacting?'正在压缩原生上下文':session.operationPending?'会话操作正在提交':blockedReason} onSubmit={(text,references,webSearch,toolSearch,tools)=>{resumeFollowing();return session.send(text,references,webSearch,toolSearch,tools);}} onStop={!imageLocked&&session.running&&allowedActions?.interrupt.allowed!==false?()=>void session.interrupt():undefined}/></footer>
  </main>{preview && preview.base === sessionBase && <ImagePreviewDialog image={preview} onClose={closePreview} />}{textPreview && <TextPreviewDialog file={textPreview} onClose={closePreview} />}</ConversationImages.Provider></AttachmentPreviews.Provider>;
}
