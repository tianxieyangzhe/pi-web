import {Button} from '../../components/button';
import { useIdentity } from '../../auth/login-gate';
import { randomUUID } from '../../api/random-uuid';
import { ArrowUp, LoaderCircle, Paperclip, Square, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { InspectionControls } from '../inspector/inspection-controls';
import { useCallback, useContext, useEffect, useId, useImperativeHandle, useRef, useState, useSyncExternalStore, type Ref, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
import type { MessageReference } from '../../../src/domain/message-references';
import type { SessionContextFile } from '../../../src/application/ports/session-context-files';
import { ReferencePicker, AssistantPicker, readReference } from './reference-picker';
import { attachmentOnlyMessage, clipboardFiles } from './clipboard';
import { InlineComposerEditor, type InlineEditorHandle } from './inline-composer-editor';
import { ErrorToast } from './error-toast';
import { ConversationImages } from './conversation-images';
import { ToolPicker } from './tool-picker';
import type { ToolCatalog, ToolOptions } from '../../../src/domain/tool-options';

import { sessionImageUrl, type SessionImageReference } from '../../../src/domain/conversation-images';
import type { SessionTree } from '../../domain/models';
import { recallInput, resolveComposerFiles, validateComposerFiles, type ComposerFile } from './composer-history';

const fileIds = new WeakMap<ComposerFile,string>();
const filenameSegmenter = new Intl.Segmenter();
function fileId(file:ComposerFile) { let id=fileIds.get(file);if(!id){id=randomUUID();fileIds.set(file,id);}return id; }
function DraftAttachment({ file, sessionBase, disabled, onRemove }: {
  file: ComposerFile; sessionBase: string | null; disabled: boolean; onRemove: () => void;
}) {
  const images = useContext(ConversationImages);
  const [objectUrl, setObjectUrl] = useState<string>();
  useEffect(() => {
    if (!(file instanceof File) || !file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const src = 'data' in file ? `data:${file.mimeType};base64,${file.data}`
    : 'imageRef' in file && sessionBase ? sessionImageUrl(sessionBase, file.imageRef) : objectUrl;
  const name = file.name;
  const textPreview = useCallback(async () => {
    const isText = file instanceof File && (file.type.startsWith('text/') || /\.(txt|md|markdown|json|yaml|yml|xml|csv|log|js|ts|tsx|jsx|css|html|sql|py|sh)$/i.test(name));
    if (!isText) return;
    const text = (await file.text()).slice(0, 256 * 1024);
    images?.previewText({ name, text });
  }, [file, images, name]);
  const characters = Array.from(filenameSegmenter.segment(name), part => part.segment);
  const shortName = characters.length > 6 ? `${characters.slice(0, 5).join('')}…` : name;
  return <li className="flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-700">
    {src && images ? <Button variant="ghost" size="icon" type="button" aria-label={`查看 ${name}`} onClick={() => images.preview({ src, name })}>
      <img src={src} alt="" className="size-7 rounded object-contain" />
    </Button> : images && file instanceof File && (file.type.startsWith('text/') || /\.(txt|md|markdown|json|yaml|yml|xml|csv|log|js|ts|tsx|jsx|css|html|sql|py|sh)$/i.test(name))
      ? <Button variant="ghost" size="icon" type="button" aria-label={`预览 ${name}`} onClick={() => void textPreview()}><Paperclip size={14} /></Button>
      : <Paperclip size={14} className="shrink-0" aria-hidden="true" />}
    <span className="min-w-0 truncate" title={name} aria-label={name}>{shortName}</span>
    <Button variant="ghost" size="iconCompact" type="button" aria-label={`移除 ${name}`} disabled={disabled} onClick={onRemove}><X size={14} /></Button>
  </li>;
}
type ComposerDraft = { value: string; references: ComposerFile[] };
const emptyDraft: ComposerDraft = { value: '', references: [] };
const drafts = new Map<string, ComposerDraft>();
const draftListeners = new Map<string, Set<() => void>>();

function saveDraft(key: string, draft: ComposerDraft) {
  if (draft.value || draft.references.length) drafts.set(key, draft);
  else drafts.delete(key);
  draftListeners.get(key)?.forEach(notify => notify());
}

export function shouldSubmitOnEnter(event: Pick<KeyboardEvent<HTMLElement>, 'key' | 'shiftKey' | 'nativeEvent'>, compositionActive: boolean) {
  return event.key === 'Enter' && !event.shiftKey && !compositionActive && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229;
}
export type ConversationInputHandle = {
  focus(): void;
  addImage(file: SessionImageReference): void;
  onDragOver(event: DragEvent<HTMLElement>): void;
  onDrop(event: DragEvent<HTMLElement>): void;
  onPaste(event: ClipboardEvent<HTMLElement>): void;
};
export function PromptInput({ conversationInput, runOperation, placeholder, running, stopping = false, blocked = false, imageLocked = false, draftKey, blockedReason, tree, sessionBase, onSubmit, onStop, assistantProjectId, assistantWorkspaceId, assistantName, onSelectAssistant, contextFiles, onRemoveContextFile }: {
  conversationInput: Ref<ConversationInputHandle>;
  runOperation?: import('./use-session-tree').SessionOperationRunner;
  placeholder: string; running: boolean; stopping?: boolean; blocked?: boolean; imageLocked?: boolean; draftKey: string; blockedReason?: string;
  tree: SessionTree;
  sessionBase: string | null;
  onSubmit: (value: string, references: MessageReference[], webSearch?: boolean, toolSearch?: boolean, tools?: ToolOptions) => void | Promise<void>;
  onStop?: () => void;
  assistantProjectId?:string; assistantWorkspaceId?:string; assistantName?:string;
  onSelectAssistant?:(id:string|null,signal:AbortSignal)=>Promise<void>;
  contextFiles: SessionContextFile[];
  onRemoveContextFile: (id: string) => Promise<void>;
}) {
  const identity = useIdentity();
  const controls = useContext(InspectionControls);
  const canConfigureTools = identity?.permissions.canConfigureTools === true;
  const savedDraft = useSyncExternalStore(useCallback(notify => {
    const listeners = draftListeners.get(draftKey) ?? new Set();
    draftListeners.set(draftKey, listeners);
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
      if (!listeners.size) draftListeners.delete(draftKey);
    };
  }, [draftKey]), () => drafts.get(draftKey) ?? emptyDraft, () => emptyDraft);
  const [history, setHistory] = useState<(ComposerDraft & { id: string }) | null>(null);
  const { value, references } = history ?? savedDraft;
  const searchGroup = useId();
  const [searchMode, setSearchMode] = useState<'builtin' | 'tool' | 'none'>('builtin');
  const [catalog, setCatalog] = useState<ToolCatalog | null>(null);
  const [toolSelection, setToolSelection] = useState<string[] | null>(null);
  const [catalogError, setCatalogError] = useState('');
  useEffect(() => {
    if (!canConfigureTools) { setCatalog(null); setToolSelection(null); setCatalogError(''); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => { void fetch('/api/tools', { signal: controller.signal, cache: 'no-store' }).then(async response => {
      if (!response.ok) throw new Error('无法加载工具目录');
      const body: { data: ToolCatalog } = await response.json();
      if (!controller.signal.aborted) { setCatalog(body.data); setCatalogError(''); }
    }).catch(() => { if (!controller.signal.aborted) setCatalogError('无法加载工具目录'); }); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [canConfigureTools]);
  const selectedTools = toolSelection ?? [
    ...(catalog?.items.filter(item => item.defaultSelected).map(item => item.id) ?? []),
    ...(searchMode === 'tool' ? ['web_fetch'] : []),
  ];
  const selectedItems = catalog?.items.filter(item => selectedTools.includes(item.id)) ?? [];
  const invalidTools = canConfigureTools && selectedItems.some(item => !item.available || item.incompatibleWith.some(id => selectedTools.includes(id)));
  function toggleTool(id: string, checked: boolean) {
    setToolSelection(checked ? [...new Set([...selectedTools, id])] : selectedTools.filter(item => item !== id));
    if (id === 'web_fetch') setSearchMode(current => checked ? 'tool' : current === 'tool' ? 'none' : current);
  }
  function selectSearch(mode: 'builtin' | 'tool' | 'none') {
    setSearchMode(mode);
    if (catalog) {
      const withoutSearch = selectedTools.filter(id => id !== 'web_fetch');
      setToolSelection(mode === 'tool' ? [...withoutSearch, 'web_fetch'] : withoutSearch);
    }
  }
  const [submitting, setSubmitting] = useState(false), [savingFiles, setSavingFiles] = useState(false), [applyingAssistant,setApplyingAssistant]=useState(false), [referenceError, setReferenceError] = useState('');
  const submitLock = useRef(false), fileLock = useRef(false), compositionActive = useRef(false);
  const editor = useRef<InlineEditorHandle>(null);
  useEffect(() => {
    setSearchMode('builtin'); setToolSelection(null); setHistory(null); setReferenceError('');
    compositionActive.current = false;
  }, [draftKey]);
  const filesDisabled = running || submitting || savingFiles || blocked || stopping;
  function change(next: string) {
    setHistory(null);
    saveDraft(draftKey, { value: next, references });
  }
  async function mutateFiles(work: () => Promise<void>) {
    if (fileLock.current || filesDisabled) return;
    fileLock.current = true; setSavingFiles(true); setReferenceError('');
    try { await work(); }
    catch (error) { setReferenceError(error instanceof Error ? error.message : '参考文件保存失败'); }
    finally { fileLock.current = false; setSavingFiles(false); }
  }
  async function selectAssistant(id:string|null,signal:AbortSignal) {
    if(fileLock.current||submitLock.current||filesDisabled||!onSelectAssistant)throw new Error('当前无法切换助手');
    fileLock.current=true;setSavingFiles(true);setApplyingAssistant(true);
    try { await onSelectAssistant(id,signal); }
    finally { fileLock.current=false;setSavingFiles(false);setApplyingAssistant(false); }
  }
  function selectFiles(next: ComposerFile[]) {
    setHistory(null);
    saveDraft(draftKey, { value, references: next });
  }
  function addFiles(files:ComposerFile[]) {
    const next=[...references,...files];
    validateComposerFiles(next, contextFiles.length);
    selectFiles(next);setReferenceError('');
  }
  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const next = value.trim() || (references.length?attachmentOnlyMessage:'');
    if (!next || blocked || stopping || savingFiles || submitLock.current || (!running && invalidTools)) return;
    if(running&&references.length){setReferenceError('运行中仅支持文字纠正，请移除上传附件后发送');return;}
    setHistory(null);
    submitLock.current = true;
    setSubmitting(true);
    saveDraft(draftKey, emptyDraft);
    try {
      await (runOperation ?? (async work => work()))(async () => {
        const files = await resolveComposerFiles(references, sessionBase, contextFiles.length);
        const uploads = await Promise.all(files.map(file => 'imageRef' in file ? { imageRef: file.imageRef } : 'data' in file
          ? { name: file.name, data: file.data }
          : readReference(file)));
        const options = canConfigureTools && !running && catalog ? {
          enabledTools: selectedItems.filter(item => item.kind === 'tool').map(item => item.id),
          decisionEnabled: selectedItems.some(item => item.kind === 'path_decision'),
        } : undefined;
        await onSubmit(next, uploads, !running && searchMode === 'builtin', canConfigureTools ? !running && searchMode === 'tool' : undefined, options);
      });
    } catch (error) {
      if (references.length) setReferenceError(error instanceof Error ? error.message : '上传附件发送失败');
      const current = drafts.get(draftKey) ?? emptyDraft;
      const restored = [value, current.value].filter(Boolean).join('\n');
      saveDraft(draftKey, { value: restored, references: [...references, ...current.references] });
    } finally { submitLock.current = false; setSubmitting(false); }
  }
  function pasteFiles(event: ClipboardEvent<HTMLElement>) {
    if (filesDisabled) {
      if (isFileDrag(event.clipboardData) || event.clipboardData.files.length) event.preventDefault();
      return;
    }
    try {
      const pasted = clipboardFiles(event.clipboardData);
      if (!pasted) return;
      event.preventDefault(); void addFiles(pasted);
    } catch (error) { event.preventDefault(); setReferenceError(error instanceof Error ? error.message : '粘贴失败'); }
  }
  function isFileDrag(data: DataTransfer) { return Array.from(data.types).includes('Files') || Array.from(data.items).some(item => item.kind === 'file'); }
  function onDragOver(event: DragEvent<HTMLElement>) {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault(); event.dataTransfer.dropEffect = filesDisabled ? 'none' : 'copy';
  }
  function onDrop(event: DragEvent<HTMLElement>) {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault(); if (filesDisabled) return;
    try {
      const items = Array.from(event.dataTransfer.items).filter(item => item.kind === 'file');
      if (items.some(item => item.webkitGetAsEntry?.()?.isDirectory)) throw new Error('暂不支持拖入文件夹，请选择其中的文件');
      const files = items.length ? items.map(item => { const file = item.getAsFile(); if (!file) throw new Error('无法读取拖入的文件'); return file; }) : Array.from(event.dataTransfer.files);
      if (files.length) void addFiles(files);
    } catch (error) { setReferenceError(error instanceof Error ? error.message : '拖入文件失败'); }
  }
  useImperativeHandle(conversationInput, () => ({
    onDragOver, onDrop,
    focus: () => editor.current?.focus(),
    addImage(file) {
      if (filesDisabled) return;
      if (references.some(item => 'imageRef' in item && item.imageRef === file.imageRef)) return;
      try { addFiles([file]); } catch (cause) { setReferenceError(cause instanceof Error ? cause.message : "无法引用图片"); }
    },
    onPaste(event) {
      // The inline editor handles its own paste before the event bubbles here.
      if (event.defaultPrevented || imageLocked) return;
      pasteFiles(event);
      if (event.defaultPrevented) return;
      const text = event.clipboardData.getData('text/plain');
      if (text) {
        event.preventDefault();
        editor.current?.pasteText(text);
      }
    },
  }));
  function onEscape(event: KeyboardEvent<HTMLFormElement>) {
    if(event.key==='Escape'&&!event.defaultPrevented&&!event.repeat&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!compositionActive.current&&!event.nativeEvent.isComposing&&event.nativeEvent.keyCode!==229&&running&&!stopping&&onStop){
      if(document.querySelector('dialog[open]')||Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]')).some(element=>!element.closest('[hidden], [aria-hidden="true"]')&&element.getClientRects().length>0))return;
      event.preventDefault();event.stopPropagation();onStop();
    }
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      !compositionActive.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !running && !submitting && !blocked && !submitLock.current && editor.current?.canRecallHistory(history !== null, event.key)) {
      const navigation = history;
      const direction = event.key === 'ArrowUp' ? -1 : 1;
      if (!navigation && direction === 1) return;
      let recalled;
      try { recalled = recallInput(tree, navigation?.id ?? null, direction); }
      catch { event.preventDefault(); setReferenceError('无法还原历史附件，已保留当前输入'); return; }
      if (!recalled && direction === -1) {
        if (navigation) event.preventDefault();
        return;
      }
      event.preventDefault();
      // Browsing is transient. Only edits should replace the session draft.
      editor.current.focusEnd();
      setHistory(recalled ? {
        id: recalled.id,
        value: recalled.text,
        references: recalled.files,
      } : null);
      setReferenceError('');
      return;
    }
    if (shouldSubmitOnEnter(event, compositionActive.current)) { event.preventDefault(); void submit(); }
  }
  const shortcuts = 'Enter 发送 · Shift+Enter 换行 · ↑↓ 历史输入';
  const inputStatus = applyingAssistant ? '正在应用助手' : savingFiles ? '正在保存参考文件' : stopping ? '正在停止'
    : blocked ? blockedReason ?? '当前暂不能发送' : submitting ? '正在提交' : running ? '运行中纠正 · Esc 停止' : '';
  return <form className="prompt-input conversation-column" onKeyDownCapture={onEscape} onSubmit={submit}>
    {references.length > 0 && <ul aria-label="待发送附件" className="m-0 flex max-h-[25dvh] list-none flex-wrap gap-2 overflow-y-auto px-4 pt-3 pb-1">
      {references.map((file, index) => <DraftAttachment key={fileId(file)} file={file} sessionBase={sessionBase}
        disabled={imageLocked} onRemove={() => selectFiles(references.filter((_, position) => position !== index))} />)}
    </ul>}
    <InlineComposerEditor key={draftKey} editorRef={editor} value={value} onChange={event => change(event.target.value)} onCompositionStart={() => { compositionActive.current = true; }} onCompositionEnd={() => { compositionActive.current = false; }} onKeyDown={onKeyDown} onPaste={pasteFiles} placeholder={imageLocked ? '正在处理图片' : running ? '输入补充或纠正指令…' : placeholder} disabled={imageLocked} />
    {controls?.dataset.control === 'tools' && canConfigureTools && createPortal(
      <ToolPicker items={catalog?.items ?? null} selected={selectedTools} disabled={filesDisabled} error={catalogError} onToggle={toggleTool} />,
      controls
    )}
    {controls?.dataset.control === 'search' && createPortal(
      <fieldset disabled={filesDisabled} className="space-y-1 disabled:opacity-50" title="内置搜索由服务端执行；工具搜索使用部署主机网络">
        <legend className="sr-only">联网搜索</legend>
        {([['builtin', '内置搜索 · 服务端'], ['tool', '工具搜索 · 应用端'], ['none', '无搜索']] as const).map(([mode, label]) =>
          mode === 'tool' && !canConfigureTools ? null : (
            <label key={mode} className="flex items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-slate-50">
              <input type="radio" name={searchGroup} value={mode} checked={searchMode === mode}
                className="accent-emerald-700" onChange={() => selectSearch(mode)} />
              {label}
            </label>
          )
        )}
      </fieldset>, controls
    )}
    <div className="flex flex-wrap items-center justify-between gap-x-2 px-2 py-0.5">
      <div className="prompt-input__references min-w-0 flex-1 gap-x-3! gap-y-0.5! py-0! [&_.reference-picker__trigger]:py-0.5!">
        {identity?.user?.name === 'admin' && <AssistantPicker key={`assistant:${draftKey}`} assistantName={assistantName} projectId={assistantProjectId} workspaceId={assistantWorkspaceId} disabled={filesDisabled||!onSelectAssistant} onSelectAssistant={selectAssistant} />}
        <ReferencePicker onAdd={addFiles} disabled={filesDisabled} />
      </div>
      <div className="prompt-input__footer min-h-0! min-w-0 max-w-full gap-2 border-0! py-0! pr-2! pl-0!">
        {inputStatus
          ? <span className="min-w-0 max-w-48 truncate text-xs text-slate-600" role="status" title={inputStatus}>{inputStatus}</span>
          : <span className="min-w-0 text-[11px] leading-tight text-slate-500">{shortcuts}</span>}
        <div className="prompt-input__actions shrink-0">{running && onStop && <Button variant="danger" size="iconCompact" type="button" aria-label={stopping ? '正在停止' : '停止'} disabled={stopping} onClick={onStop}><Square size={14} fill="currentColor" /></Button>}<Button variant="primarySoft" size="iconCompact" type="submit" title={shortcuts} aria-label={running ? '发送纠正' : '发送'} disabled={(!value.trim()&&!references.length) || blocked || stopping || submitting || savingFiles || (!running && invalidTools)}>{submitting ? <LoaderCircle className="spin" size={15} /> : <ArrowUp size={15} />}</Button></div>
      </div>
    </div>
    {contextFiles.length > 0 && <ul aria-label="会话参考文件" className="m-0 flex w-full list-none flex-wrap gap-1 border-t border-slate-100 px-3 py-2">
      {contextFiles.map(file => <li key={file.id} className="flex min-w-0 max-w-full items-center gap-1 rounded bg-slate-50 px-2 py-1 text-xs text-slate-600" title={file.path ?? file.name}>
        <span className="truncate">{file.name}</span><Button variant="ghost" size="icon" type="button" aria-label={`删除参考文件 ${file.name}`} title="从此会话移除引用，保留原文件和历史" disabled={filesDisabled} onClick={() => void mutateFiles(() => onRemoveContextFile(file.id))} ><X size={12} /></Button>
      </li>)}
    </ul>}
    <ErrorToast message={referenceError} onDismiss={() => setReferenceError('')} />
  </form>;
}
