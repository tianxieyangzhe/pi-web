import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { KnownApi } from '@earendil-works/pi-ai';
import { ChevronDown } from 'lucide-react';
import { imageProtocols, isImageProtocol, supportsTextVerbosity, type EditableModel, type EditableProvider, type ModelIdentity, type ModelSettings } from '../../src/domain/model-settings';
import { Button } from '../components/button';
import { ErrorToast } from './conversation/error-toast';
import { SettingsPage, settingsInput, settingsLabel, settingsSelect, settingsSelectIcon, settingsTextarea } from './settings-page';

const endpoint = '/api/settings/models';
const sources = { local: '运行目录', global: '全局目录（~/.pi/agent）', native: 'Pi 内置，首次保存写入运行目录' };
const modelKey = (model: ModelIdentity) => JSON.stringify([model.provider, model.modelId]);
const providerFields = ['api', 'baseUrl'] as const;
const chatProtocols: readonly KnownApi[] = [
  'openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai',
  'azure-openai-responses', 'openai-codex-responses', 'bedrock-converse-stream', 'google-vertex',
  'mistral-conversations', 'pi-messages',
];
const modelTabs = [{ id: 'chat', label: '对话模型' }, { id: 'image', label: '图片模型' }] as const;

type Editor =
  | { kind: 'provider'; value?: EditableProvider }
  | { kind: 'model'; provider: string; value?: EditableModel };

async function request(init?: RequestInit): Promise<ModelSettings> {
  const response = await fetch(endpoint, { ...init, cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? '无法读取或保存模型配置');
  return body.data;
}

export function ModelSettingsPage({ onClose }: { onClose: () => void }) {
  const [view, setView] = useState<ModelSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [generation, refresh] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [providerSearch, setProviderSearch] = useState('');
  const [tab, setTab] = useState<'chat' | 'image'>('chat');
  const tabId = useId();
  const imageTab = tab === 'image';
  const editing = editor !== null;
  const editorDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!editing) return;
    const dialog = editorDialog.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [editing]);

  function openEditor(value: Editor) {
    setError('');
    setEditor(value);
  }

  function closeEditor() {
    if (lock.current) return;
    setError('');
    setEditor(null);
  }
  const lock = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    request({ signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) { setView(value); setError(''); }
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '无法读取模型配置');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [generation]);

  async function save(body: Record<string, unknown>) {
    if (!view || lock.current) return;
    lock.current = true;
    setBusy(true); setError(''); setNotice('');
    try {
      const next = await request({ method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': view.revision }, body: JSON.stringify(body) });
      if (alive.current) { setView(next); setEditor(null); setNotice('已保存'); }
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : '保存失败');
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function saveDefaults(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const raw = String(form.get('defaultModel'));
    const [provider, modelId] = raw ? JSON.parse(raw) as [string, string] : [null, null];
    const enabledModels = String(form.get('enabledModels')).split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    const image = String(form.get('defaultImageModel') ?? '');
    const selection = view?.imageDefault ? modelKey(view.imageDefault) : '';
    const body: Record<string, unknown> = { operation: 'defaults', provider, modelId, enabledModels };
    if (image !== selection) {
      const [imageProvider, imageModelId] = image ? JSON.parse(image) as [string, string] : [null, null];
      body.imageDefault = image ? { provider: imageProvider, modelId: imageModelId } : null;
    }
    void save(body);
  }

  function saveEditor(event: FormEvent<HTMLFormElement>, current: Editor) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { operation: current.kind, id: current.value?.id ?? String(form.get('id')).trim() };
    const name = String(form.get('name')).trim();
    if (name || current.value?.name) body.name = name;
    if (current.kind === 'provider') {
      for (const key of providerFields) {
        const value = String(form.get(key)).trim();
        if (value || current.value?.[key]) body[key] = value;
      }
      const apiKey = String(form.get('apiKey'));
      if (apiKey.trim()) body.apiKey = apiKey;
    } else {
      body.provider = current.provider;
      if (editorIsImage) { void save(body); return; }
      const verbosity = form.get('verbosity');
      if (typeof verbosity === 'string' && verbosity !== (current.value?.verbosity ?? '')) body.verbosity = verbosity || null;
      for (const key of ['contextWindow', 'maxTokens'] as const) {
        const value = String(form.get(key));
        if (value || current.value?.[key] !== undefined) body[key] = value ? Number(value) : null;
      }
      const imageInput = String(form.get('imageInput'));
      if(imageInput!==''||current.value?.input!==undefined)body.input=imageInput===''?null:current.value?.input&&String(current.value.input.includes('image'))===imageInput?current.value.input:imageInput==='true'?['text','image']:['text'];
      const reasoning = form.get('reasoning');
      if (reasoning !== '' || current.value?.reasoning !== undefined) body.reasoning = reasoning === '' ? null : reasoning === 'true';
    }
    void save(body);
  }

  const search = providerSearch.trim().toLowerCase();
  const visibleProviders = view?.providers.filter(provider =>
    provider.id.toLowerCase().includes(search) || provider.name?.toLowerCase().includes(search),
  ).flatMap(provider => {
    const matchesProtocol = isImageProtocol(provider.api) === imageTab;
    const models = provider.models.filter(model => isImageProtocol(model.api ?? provider.api) === imageTab);
    return matchesProtocol || models.length ? [{ provider, models, canAddModel: matchesProtocol }] : [];
  }) ?? [];
  const selectedDefault = view?.models.find(model => model.provider === view.defaults?.provider && model.modelId === view.defaults?.modelId);

  const editorModelApi = editor?.kind === 'model'
    ? editor.value?.api ?? view?.providers.find(provider => provider.id === editor.provider)?.api
    : undefined;
  const editorIsImage = isImageProtocol(editorModelApi);
  const editorProtocols: readonly string[] = editor?.kind === 'provider' && !editor.value
    ? (imageTab ? imageProtocols : chatProtocols)
    : [...chatProtocols, ...imageProtocols];
  const selectedImage = view?.imageDefault ? modelKey(view.imageDefault) : '';
  const imageDefaultAvailable = view?.imageModels.some(model => modelKey(model) === selectedImage);
  const editorTitle = editor ? `${editor.value ? '编辑' : '新增'}${editor.kind === 'provider' ? '供应商' : '模型'}` : '';
  const editorForm = editor && <form key={JSON.stringify([editor.kind, editor.kind === 'model' ? editor.provider : '', editor.value?.id])} onSubmit={event => saveEditor(event, editor)}>
      <h3 className="mb-3 text-sm font-medium">{editorTitle}</h3>
      <ErrorToast message={error} onDismiss={() => setError('')}/>
      <fieldset disabled={busy || loading} className="grid gap-3 sm:grid-cols-2">
        <label className={settingsLabel}>{editor.kind === 'provider' ? '供应商 ID' : '模型 ID'}<input className={`${settingsInput} mt-1`} name="id" defaultValue={editor.value?.id} readOnly={!!editor.value} required maxLength={512}/></label>
        <label className={settingsLabel}>显示名称<input className={`${settingsInput} mt-1`} name="name" defaultValue={editor.value?.name} maxLength={4096}/></label>
        {editor.kind === 'provider' ? <>
          <label className={settingsLabel}>API 协议
            <span className="relative mt-1 block">
              <select className={settingsSelect} name="api" defaultValue={editor.value?.api ?? (!editor.value && imageTab ? imageProtocols[0] : '')}>
                {(editor.value || !imageTab) && <option value="">Pi 缺省</option>}
                {editorProtocols.map(protocol => <option key={protocol} value={protocol}>{protocol}</option>)}
                {editor.value?.api && !editorProtocols.includes(editor.value.api) && <option value={editor.value.api}>{editor.value.api}</option>}
              </select>
              <ChevronDown size={15} aria-hidden="true" className={settingsSelectIcon}/>
            </span>
          </label>
          <label className={settingsLabel}>接口地址
            <input className={`${settingsInput} mt-1`} name="baseUrl" defaultValue={editor.value?.baseUrl} maxLength={4096} placeholder="留空保留未显示的地址或使用 Pi 缺省"/>
          </label>
          <label className={`${settingsLabel} sm:col-span-2`}>API Key<input className={`${settingsInput} mt-1`} type="password" name="apiKey" autoComplete="new-password" maxLength={8192} placeholder={editor.value?.hasApiKey ? '已配置，留空保留' : '可使用环境变量引用，如 $API_KEY'}/></label>
        </> : !editorIsImage && <>
          <label className={settingsLabel}>上下文容量<input className={`${settingsInput} mt-1`} type="number" min="1" name="contextWindow" defaultValue={editor.value?.contextWindow}/></label>
          <label className={settingsLabel}>最大输出 Token<input className={`${settingsInput} mt-1`} type="number" min="1" name="maxTokens" defaultValue={editor.value?.maxTokens ?? 128000}/></label>
          {supportsTextVerbosity(editorModelApi) && <label className={settingsLabel}>输出详略
            <select className={`${settingsSelect} mt-1 appearance-auto!`} name="verbosity" defaultValue={editor.value?.verbosity ?? ''}>
              <option value="">未设置</option>
              <option value="low">低</option>
              <option value="medium">中</option>
              <option value="high">高</option>
            </select>
          </label>}
          <label className={settingsLabel}>推理能力<select className={`${settingsSelect} mt-1 appearance-auto!`} name="reasoning" defaultValue={editor.value?.reasoning === undefined ? '' : String(editor.value.reasoning)}>
            <option value="">Pi 缺省</option><option value="true">支持</option><option value="false">不支持</option>
          </select></label>
          <label className={settingsLabel}>图片识别<select className={`${settingsSelect} mt-1 appearance-auto!`} name="imageInput" defaultValue={editor.value?.input===undefined?'':String(editor.value.input.includes('image'))}>
            <option value="">Pi 缺省</option><option value="true">支持</option><option value="false">不支持</option>
          </select><span className="mt-1 block text-xs font-normal text-slate-500">允许模型接收图片并理解图片内容。</span></label>
        </>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" onClick={closeEditor}>取消</Button><Button type="submit" variant="primary">{busy ? '保存中…' : '保存'}</Button></div>
      </fieldset>
    </form>;

  return <SettingsPage kind="应用配置" title="设置" busy={busy} onClose={onClose} wide>
    {!editing && <ErrorToast message={error} onDismiss={() => setError('')}/>}
    {loading && <p role="status" className="text-sm text-slate-500">正在读取模型配置…</p>}
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
      {view && <p className="text-xs text-slate-600">配置来源 · {sources[view.source]}</p>}
      <Button type="button" disabled={loading || busy} onClick={() => refresh(value => value + 1)}>重新加载配置</Button>
    </div>
    {notice && <p role="status" className="mb-4 text-xs text-emerald-700">{notice}</p>}
    {view && <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <form key={`defaults:${view.revision}`} className="space-y-4 rounded-xl border border-slate-200 p-4" onSubmit={saveDefaults}>
        <h2 className="text-sm font-semibold">默认模型</h2>
        <fieldset disabled={busy || loading} className="space-y-4">
          <label className={settingsLabel}>默认对话模型
            <select className={`${settingsSelect} mt-1 appearance-auto!`} name="defaultModel" defaultValue={selectedDefault ? modelKey(selectedDefault) : ''}>
              <option value="">未设置</option>
              {view.models.map(model => <option key={modelKey(model)} value={modelKey(model)}>{model.provider} / {model.modelId}</option>)}
            </select>
          </label>
          <label className={settingsLabel}>默认图片模型
            <select className={`${settingsSelect} mt-1 appearance-auto!`} name="defaultImageModel" defaultValue={selectedImage}>
              <option value="">未设置</option>
              {selectedImage && !imageDefaultAvailable && <option value={selectedImage}>{view.imageDefault?.provider} / {view.imageDefault?.modelId}（不可用）</option>}
              {view.imageModels.map(model => <option key={modelKey(model)} value={modelKey(model)}>{model.provider} / {model.modelId}</option>)}
            </select>
          </label>
          <label className={settingsLabel}>启用对话模型范围
            <textarea className={`${settingsTextarea} mt-1 font-mono`} name="enabledModels" rows={4} defaultValue={view.enabledModels.join('\n')} placeholder="每行一条，例如 openai/*。留空启用所有模型。"/>
          </label>
          <Button type="submit" variant="primary">保存默认模型</Button>
        </fieldset>
      </form>
      <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 p-4">
        <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-semibold">供应商与自定义模型</h2>
          <Button type="button" disabled={busy || loading} onClick={() => openEditor({ kind: 'provider' })}>新增供应商</Button>
        </div>
        <div role="tablist" aria-label="模型类型" className="flex border-b border-slate-200">
          {modelTabs.map(({ id, label }) => <Button key={id} id={`${tabId}-${id}`} variant="tab" selected={tab === id} type="button"
            role="tab" aria-selected={tab === id} aria-controls={`${tabId}-panel`} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}
            onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === 'Home' ? 'chat' : event.key === 'End' ? 'image' : id === 'chat' ? 'image' : 'chat';
              setTab(next);
              document.getElementById(`${tabId}-${next}`)?.focus();
            }}>{label}</Button>)}
        </div>
        <div id={`${tabId}-panel`} role="tabpanel" aria-labelledby={`${tabId}-${tab}`} className="space-y-3">
          <label className={settingsLabel}>搜索供应商
            <input type="search" className={`${settingsInput} mt-1`} value={providerSearch} onChange={event => setProviderSearch(event.target.value)} placeholder="按名称或 ID 搜索"/>
          </label>
          {editing && <dialog ref={editorDialog} aria-label={editorTitle}
            className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-[40rem] overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 text-slate-800 shadow-xl backdrop:bg-slate-900/30 sm:p-6"
            onCancel={event => { event.preventDefault(); closeEditor(); }}>
            {editorForm}
          </dialog>}
          {!visibleProviders.length && <p className="text-xs text-slate-500">{search ? '没有匹配的供应商' : '暂无自定义供应商'}</p>}
          {visibleProviders.map(({ provider, models, canAddModel }) => <section key={provider.id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0"><h3 className="break-words text-sm font-medium">{provider.name || provider.id}</h3>{provider.name && <p className="break-words text-xs text-slate-500">{provider.id}</p>}</div>
              <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy || loading} onClick={() => openEditor({ kind: 'provider', value: provider })}>编辑供应商</Button>
                {canAddModel && <Button type="button" disabled={busy || loading} onClick={() => openEditor({ kind: 'model', provider: provider.id })}>新增模型</Button>}
                <Button type="button" variant="danger" disabled={busy || loading} onClick={() => {
                  const name = provider.name || provider.id;
                  if (window.confirm(`删除供应商“${name}”？其 ${provider.models.length} 个自定义模型也会一并删除。`)) {
                    void save({ operation: 'delete-provider', id: provider.id });
                  }
                }}>删除供应商</Button>
              </div>
            </div>
            {models.length > 0 && <details key={tab} open={imageTab} className="mt-3 border-t border-slate-200 pt-2">
              <summary className="cursor-pointer text-xs font-medium text-slate-700">自定义模型（{models.length}）</summary>
              {models.map(model => <div key={model.id} className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                <span className="min-w-0 break-words text-xs">{model.name ? `${model.name} · ${model.id}` : model.id}</span>
                <div className="flex shrink-0 gap-2"><Button type="button" disabled={busy || loading} onClick={() => openEditor({ kind: 'model', provider: provider.id, value: model })}>编辑</Button>
                  <Button variant="danger" type="button" disabled={busy || loading} aria-label={`删除模型 ${model.id}`} onClick={() => {
                    if (window.confirm(`删除自定义模型“${model.id}”？`)) void save({ operation: 'delete-model', provider: provider.id, id: model.id });
                  }}>删除</Button></div>
              </div>)}
            </details>}
          </section>)}
        </div>
      </section>
    </div>}
  </SettingsPage>;
}
