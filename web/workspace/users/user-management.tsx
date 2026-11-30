import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, LoaderCircle, Plus, RefreshCw, Users } from 'lucide-react';
import type { UserView } from '../../../src/domain/user';
import type { ToolCatalog } from '../../../src/domain/tool-options';
import type { WorkspaceRecord } from '../../../src/domain/workspace';
import type { Project } from '../../domain/models';
import { usersApi, type PendingUserDeletion } from '../../api/users-client';
import { subscribeApplicationResource } from '../../api/application-events';
import { Button } from '../../components/button';
import { ErrorToast } from '../conversation/error-toast';
import { settingsInput, settingsLabel, settingsSelect, settingsSelectIcon } from '../settings-page';

type Props = { projects: Project[]; workspaces: WorkspaceRecord[] };
export function UserManagement(props: Props) {
  const [items, setItems] = useState<UserView[]>([]);
  const [pendingDeletions, setPendingDeletions] = useState<PendingUserDeletion[]>([]);
  const [loading, setLoading] = useState(true), [available, setAvailable] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [editor, setEditor] = useState<UserView | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const alive = useRef(true), version = useRef(0), actionLock = useRef(false);
  async function reload() {
    const current = ++version.current;
    setLoading(true);
    try {
      const result = await usersApi.list();
      if (alive.current && current === version.current) { setItems(result.items); setPendingDeletions(result.pendingDeletions ?? []); setAvailable(true); setError(''); }
    } catch (cause) {
      if (alive.current && current === version.current) { setError(cause instanceof Error ? cause.message : '无法读取访客'); setAvailable(false); }
    } finally { if (alive.current) setLoading(false); }
  }
  useEffect(() => {
    alive.current = true;
    void reload();
    const unsubscribe = subscribeApplicationResource<{ items: UserView[]; pendingDeletions?: PendingUserDeletion[] }>('/api/users', value => {
      version.current++; setItems(value.items); setPendingDeletions(value.pendingDeletions ?? []); setAvailable(true); setLoading(false); setError('');
    }, message => { version.current++; setLoading(false); setAvailable(false); setError(message); });
    return () => { alive.current = false; version.current++; unsubscribe(); };
  }, []);
  async function forceLogout(user: UserView) {
    if (actionLock.current || !window.confirm(`强制下线“${user.name}”？未完成的任务将被停止，已产生的文件和会话历史会保留。`)) return;
    actionLock.current = true; setBusyId(user.id); setError(''); setNotice('');
    try {
      await usersApi.forceLogout(user.id);
      if (alive.current) { setNotice(`“${user.name}”已下线。`); await reload(); }
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : '下线未确认，请使用原操作重试'); }
    finally { actionLock.current = false; if (alive.current) setBusyId(null); }
  }
  async function removeUser(user: { id: string; name: string; revision: number }, retry = false) {
    if (actionLock.current || !retry && !window.confirm(`删除访客“${user.name}”？将删除本应用内该访客账号、私有会话记录和个人目录中的全部文件。项目、工作区源文件及 Pi 历史保留。`)) return;
    actionLock.current = true; setBusyId(user.id); setError(''); setNotice('');
    try {
      await usersApi.remove(user);
      if (alive.current) { setNotice(`“${user.name}”已删除。`); await reload(); }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '删除结果未确认，请核对后重试';
      if (alive.current) { await reload(); setError(message); }
    } finally { actionLock.current = false; if (alive.current) setBusyId(null); }
  }
  const name = (ids: string[], resources: { id: string; name: string }[]) => ids.map(id => resources.find(item => item.id === id)?.name ?? id).join('、') || '未分配';
  return <section className="role-editor flex min-h-0 min-w-0 flex-col overflow-hidden bg-white" aria-label="访客管理">
    <ErrorToast message={error} onDismiss={() => setError('')} />
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-6 sm:px-8">
      <div className="flex items-center gap-3"><span className="rounded-xl bg-emerald-50 p-3 text-emerald-700"><Users size={20} aria-hidden="true" /></span><div><h1 className="m-0 text-xl font-semibold text-slate-800">{editor ? editor === 'new' ? '创建访客' : `编辑访客 · ${editor.name}` : '访客管理'}</h1><p className="mt-1 text-xs leading-5 text-slate-500">配置访客的项目、工作区与固定工具许可。</p></div></div>
      {editor ? <Button type="button" onClick={() => setEditor(null)} disabled={busyId !== null}><ArrowLeft />返回列表</Button> : <div className="flex gap-2"><Button type="button" disabled={loading || busyId !== null} onClick={() => void reload()}><RefreshCw />刷新</Button><Button type="button" variant="primary" disabled={!available || busyId !== null} onClick={() => { setNotice(''); setEditor('new'); }}><Plus />创建访客</Button></div>}
    </header>
    {notice && <p role="status" className="m-0 border-b border-emerald-100 bg-emerald-50 px-8 py-3 text-xs text-emerald-800">{notice}</p>}
    {!available && !loading && <p role="status" className="m-0 border-b border-amber-100 bg-amber-50 px-8 py-3 text-xs leading-5 text-amber-800">访客数据同步不可用，已暂停修改。可显式刷新重试。</p>}
    {editor ? <UserForm key={editor === 'new' ? 'new' : editor.id} {...props} target={editor === 'new' ? null : editor} items={items} available={available} onBusy={busy => setBusyId(busy ? 'form' : null)} onCancel={() => setEditor(null)} onSaved={user => { setEditor(null); setNotice(`“${user.name}”已保存。`); void reload(); }} /> : <div className="min-h-0 flex-1 overflow-auto p-6 sm:p-8">
      {loading && !items.length && <p role="status" className="flex items-center gap-2 text-xs text-slate-500"><LoaderCircle size={14} className="animate-spin" />正在加载访客…</p>}
      <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[760px] text-left text-xs leading-5"><thead className="border-b border-slate-200 bg-slate-50 text-slate-500"><tr>{['访客', '状态', '在线状态 / IP', '资源', '工具许可', '操作'].map(label => <th key={label} className="px-4 py-3 font-normal">{label}</th>)}</tr></thead><tbody>{items.map(user => <tr key={user.id} className="border-b border-slate-100 align-top last:border-0">
        <td className="px-4 py-4"><span className="font-medium text-slate-800">{user.name}</span><span className="mt-1 block text-slate-400">{user.name === 'admin' ? '固定管理员' : `配置版本 ${user.revision}`}</span></td>
        <td className="px-4 py-4 text-slate-600">{user.status === 'enabled' ? '启用' : '停用'}</td>
        <td className="px-4 py-4"><span className={user.onlineStatus === 'online' ? 'text-emerald-700' : 'text-slate-500'}>{user.onlineStatus === 'online' ? '在线' : '离线'}</span><span className="mt-1 block text-slate-400">{user.loginIp ?? '未知'}</span></td>
        <td className="max-w-64 break-words px-4 py-4 text-slate-600">{user.name === 'admin' ? '全部资源' : <><div>项目：{name(user.projectIds, props.projects)}</div><div className="mt-1">工作区：{name(user.workspaceIds, props.workspaces)}</div></>}</td>
        <td className="max-w-52 break-words px-4 py-4 text-slate-600">{user.name === 'admin' ? '管理员配置' : user.allowedTools.join('、') || '无普通工具'}</td>
        <td className="px-4 py-4"><div className="flex flex-wrap gap-2">{user.permissions.canEdit && <Button type="button" disabled={!available || busyId !== null} onClick={() => setEditor(user)}>编辑</Button>}{(user.permissions.canForceLogout || usersApi.pendingLogout(user.id)) && <Button type="button" disabled={!available || busyId !== null} onClick={() => void forceLogout(user)}>{busyId === user.id ? '正在下线…' : usersApi.pendingLogout(user.id) ? '核对下线结果' : '强制下线'}</Button>}{user.permissions.canDelete && <Button type="button" variant="danger" disabled={!available || busyId !== null} onClick={() => void removeUser(user)}>{busyId === user.id ? '正在删除…' : '删除'}</Button>}{user.name === 'admin' && <span className="text-slate-400">不可修改</span>}</div></td>
      </tr>)}</tbody></table></div>
      {pendingDeletions.map(pending => <div key={pending.userId} className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800"><span>“{pending.name}”的删除仍需核对或完成目录清理。</span><Button type="button" disabled={!available || busyId !== null} onClick={() => void removeUser({ id: pending.userId, name: pending.name, revision: pending.revision }, true)}>核对并继续删除</Button></div>)}
      <p className="mt-4 text-xs leading-6 text-slate-400">在线访客需先强制下线，再修改授权或删除。删除仅清理本应用内访客账号、私有会话记录及个人目录，保留项目、工作区源文件和 Pi 历史。</p>
    </div>}
  </section>;
}

function UserForm({ target, items, projects, workspaces, available, onBusy, onCancel, onSaved }: Props & { target: UserView | null; items: UserView[]; available: boolean; onBusy: (busy: boolean) => void; onCancel: () => void; onSaved: (user: UserView) => void }) {
  const [name, setName] = useState(target?.name ?? ''), [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState('');
  const [status, setStatus] = useState(target?.status ?? 'enabled');
  const [projectIds, setProjectIds] = useState(target?.projectIds ?? []), [workspaceIds, setWorkspaceIds] = useState(target?.workspaceIds ?? []), [tools, setTools] = useState(target?.allowedTools ?? []);
  const [catalog, setCatalog] = useState<ToolCatalog | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const alive = useRef(true), lock = useRef(false);
  useEffect(() => { alive.current = true; usersApi.tools().then(value => { if (alive.current) setCatalog(value); }).catch(cause => { if (alive.current) setError(cause instanceof Error ? cause.message : '无法读取工具候选'); }); return () => { alive.current = false; }; }, []);
  const latest = target ? items.find(user => user.id === target.id) : null;
  const editable = available && (!target || latest?.permissions.canEdit === true && latest.revision === target.revision);
  const changed = !target || status !== target.status || password !== '' || JSON.stringify([...projectIds].sort()) !== JSON.stringify([...target.projectIds].sort()) || JSON.stringify([...workspaceIds].sort()) !== JSON.stringify([...target.workspaceIds].sort()) || JSON.stringify([...tools].sort()) !== JSON.stringify([...target.allowedTools].sort());
  const toggle = (values: string[], id: string) => values.includes(id) ? values.filter(value => value !== id) : [...values, id];
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (lock.current || !editable || !catalog || !changed) return;
    if (password !== confirmation) { setError('两次输入的密码不一致'); return; }
    if ((!target || password) && ([...password].length < 6 || [...password].length > 12 || password.includes('\0'))) { setError('访客密码需为6～12个字符，无复杂度要求'); return; }
    lock.current = true; setBusy(true); onBusy(true); setError('');
    try {
      const saved = await usersApi.save(target, { ...(target ? { status } : { name }), projectIds, workspaceIds, allowedTools: tools, ...(!target || password ? { password } : {}) });
      if (alive.current) { setPassword(''); setConfirmation(''); onSaved(saved); }
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : '保存失败'); }
    finally { lock.current = false; if (alive.current) { setBusy(false); onBusy(false); } }
  }
  const choices = (label: string, resources: { id: string; name: string }[], selected: string[], update: (ids: string[]) => void, field: 'projectIds' | 'workspaceIds') => <fieldset className="min-w-0 rounded-xl border border-slate-200 p-4"><legend className="px-1 text-xs text-slate-700">{label}</legend><div className="max-h-60 space-y-2 overflow-auto">{resources.map(resource => { const owner = items.find(user => user.id !== target?.id && user[field].includes(resource.id)); return <label key={resource.id} className="flex items-start gap-2 text-xs leading-5 text-slate-600"><input type="checkbox" className="mt-1 accent-emerald-700" checked={selected.includes(resource.id)} disabled={busy || !editable || !!owner} onChange={() => update(toggle(selected, resource.id))} /><span className="min-w-0 break-words">{resource.name}{owner && <span className="ml-2 text-slate-400">已分配给 {owner.name}</span>}</span></label>; })}{!resources.length && <p className="text-xs text-slate-400">暂无可分配的{label}</p>}</div></fieldset>;
  return <form onSubmit={save} className="min-h-0 flex-1 overflow-auto p-6 sm:p-8" aria-busy={busy}>
    <ErrorToast message={error} onDismiss={() => setError('')} />
    <div className="max-w-4xl space-y-6">
      {!editable && <p role="status" className="rounded-lg bg-amber-50 p-3 text-xs leading-6 text-amber-800">访客在线状态、配置版本或同步许可已变化，请返回列表重新打开。</p>}
      <div className="grid gap-5 sm:grid-cols-2"><label className={settingsLabel}>访客名称<input className={`${settingsInput} mt-2`} value={name} disabled={busy || !!target || !editable} required autoComplete="off" onChange={event => setName(event.target.value)} placeholder="创建后不可修改" /></label>{target && <label className={settingsLabel}>启停状态<span className="relative mt-2 block"><select className={settingsSelect} value={status} disabled={busy || !editable} onChange={event => setStatus(event.target.value as UserView['status'])}><option value="enabled">启用</option><option value="disabled">停用</option></select><ChevronDown size={15} aria-hidden="true" className={settingsSelectIcon} /></span></label>}</div>
      <div className="grid gap-5 sm:grid-cols-2"><label className={settingsLabel}>{target ? '重置密码（留空保留）' : '初始密码'}<input type="password" autoComplete="new-password" className={`${settingsInput} mt-2`} value={password} required={!target} disabled={busy || !editable} onChange={event => setPassword(event.target.value)} placeholder="6～12位，无复杂度要求" /></label><label className={settingsLabel}>确认密码<input type="password" autoComplete="new-password" className={`${settingsInput} mt-2`} value={confirmation} required={!target || !!password} disabled={busy || !editable} onChange={event => setConfirmation(event.target.value)} /></label></div>
      <section><h2 className="text-sm font-medium text-slate-800">资源授权</h2><p className="mb-4 text-xs leading-6 text-amber-700">访客会话独立保存，不共享管理员或其他访客的会话历史。资源不选表示没有访问权。</p><div className="grid gap-4 sm:grid-cols-2">{choices('独立项目', projects, projectIds, setProjectIds, 'projectIds')}{choices('工作区', workspaces, workspaceIds, setWorkspaceIds, 'workspaceIds')}</div></section>
      <section><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-medium text-slate-800">固定工具许可</h2><span className="text-xs text-emerald-700">路径决策始终开启</span></div><p className="mb-3 text-xs leading-6 text-slate-500">默认全部屏蔽。访客不能增减工具；项目与工作区只读，文件写入限自己的访客目录。</p><div className="grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">{catalog ? catalog.items.map(tool => <label key={tool.id} className="flex items-start gap-2 text-xs leading-5 text-slate-600"><input type="checkbox" className="mt-1 accent-emerald-700" checked={tools.includes(tool.id)} disabled={busy || !editable} onChange={() => setTools(toggle(tools, tool.id))} /><span className="min-w-0"><span>{tool.name}</span><span className="mt-1 line-clamp-2 break-words text-slate-400" title={tool.available ? tool.description : tool.unavailableReason ?? '当前引擎不可用，可保存授权'}>{tool.available ? tool.description : tool.unavailableReason ?? '当前引擎不可用，可保存授权'}</span></span></label>) : <p className="text-xs text-slate-400">工具候选未就绪，请返回列表后重试。</p>}{tools.filter(id => !catalog?.items.some(tool => tool.id === id)).map(id => <label key={id} className="flex items-start gap-2 text-xs leading-5 text-amber-700"><input type="checkbox" className="mt-1 accent-emerald-700" checked disabled={busy || !editable} onChange={() => setTools(toggle(tools, id))} /><span>{id} · 已有授权，当前不可授予，请取消后保存</span></label>)}</div></section>
      <footer className="flex justify-end gap-2 border-t border-slate-100 pt-5"><Button type="button" disabled={busy} onClick={onCancel}>取消</Button><Button type="submit" variant="primary" disabled={busy || !editable || !catalog || !changed || !name || tools.some(id => !catalog.items.some(tool => tool.id === id))}>{busy && <LoaderCircle className="animate-spin" />}{busy ? '保存中…' : target ? '保存修改' : '创建访客'}</Button></footer>
    </div>
  </form>;
}
