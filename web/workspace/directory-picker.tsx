import { ErrorToast } from './conversation/error-toast';
import {Button} from '../components/button';
import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,Folder,X} from 'lucide-react';
import {workspaceApi} from '../api/workspace-client';
import {settingsInput,settingsLabel} from './settings-page';
import type {DirectoryListing} from '../../src/application/ports/workspace';
export function DirectoryPicker({ onSelect, onClose, onSelectMany, remainingSlots = 32 }: { onSelect: (path: string) => void; onClose: () => void; onSelectMany?: (paths: string[]) => void; remainingSlots?: number }) {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [pathInput, setPathInput] = useState('');
  const [target, setTarget] = useState<{ path?: string }>({});
  const [selected, setSelected] = useState<string[] | null>(null);
  const confirmed = !!listing && !loading && !error && pathInput.trim() === listing.path;
  const allSelected = selected !== null && selected.length > 0 && selected.length === listing?.directories.length;
  const overLimit = selected !== null && selected.length > remainingSlots;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    workspaceApi.directories(target.path)
      .then(value => { if (active) { setListing(value); setPathInput(value.path); } })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : '无法读取目录'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [target]);
  function navigate(path: string) {
    setSelected(null);
    setListing(null);
    setPathInput(path);
    setLoading(true);
    setTarget({ path });
  }
  function toggle(path: string) {
    setSelected(current => current === null ? null : current.includes(path) ? current.filter(item => item !== path) : [...current, path]);
  }
  return <dialog ref={dialog} className="m-auto w-[min(44rem,90vw)] rounded-xl border border-slate-200 bg-white p-5 text-slate-700 shadow-xl backdrop:bg-slate-900/30" onClose={onClose} aria-label="选择项目目录">
    <header className="mb-4 flex items-center justify-between">
      <h2 className="text-base font-semibold">选择项目目录</h2>
      <Button variant="ghost" size="icon" type="button" aria-label="关闭目录选择器" onClick={onClose}><X size={18}/></Button>
    </header>
    <form className="mb-3 flex items-end gap-2" onSubmit={event => { event.preventDefault(); if (pathInput.trim() && !loading) navigate(pathInput.trim()); }}>
      <label className={`${settingsLabel} min-w-0 flex-1`} htmlFor="workspace-directory-path">目录路径
        <input id="workspace-directory-path" type="text" value={pathInput} disabled={loading} autoComplete="off" spellCheck={false}
          placeholder="输入或粘贴绝对路径" onChange={event => { setSelected(null); setPathInput(event.target.value); }}
          className={`${settingsInput} mt-2 font-mono`}/>
      </label>
      <Button variant="primary" type="submit" disabled={loading || !pathInput.trim()} >跳转</Button>
    </form>
    <div className="mb-3 flex items-center gap-2">
      <Button variant="ghost" size="icon" type="button" disabled={!listing?.parent || loading} onClick={() => listing?.parent && navigate(listing.parent)} aria-label="上一级目录"><ArrowLeft size={16}/></Button>
      <span className="min-w-0 flex-1 break-all font-mono text-xs">{listing?.path ?? (loading ? '正在读取目录…' : '请选择目录')}</span>
      {onSelectMany && <Button type="button" className="shrink-0" disabled={!confirmed || !listing?.directories.length}
        selected={allSelected} onClick={() => listing && setSelected(allSelected ? [] : listing.directories.map(entry => entry.path))}>
        {allSelected ? '取消全选' : '全选子目录'}
      </Button>}
    </div>
    <div className="max-h-80 min-h-40 overflow-auto rounded-lg border border-slate-200">
      {loading ? <p className="p-3 text-sm" role="status">正在加载…</p> : !error && listing?.directories.map(entry =>
        <div key={entry.path} className="flex items-center gap-2 px-3">
          {selected !== null && <input type="checkbox" className="shrink-0 accent-emerald-700" aria-label={`选择目录 ${entry.name}`} checked={selected.includes(entry.path)} disabled={!confirmed} onChange={() => toggle(entry.path)}/>}
          <Button variant="ghost" size="row" type="button" onClick={() => navigate(entry.path)}><Folder size={15}/>{entry.name}</Button>
        </div>)}
      {!loading && !error && listing?.directories.length === 0 && <p className="p-3 text-sm text-slate-400">此目录下没有子目录</p>}
    </div>
    <ErrorToast message={error} onDismiss={()=>setError('')}/>
    {selected !== null && <p role="status" className={`mt-3 text-xs ${overLimit ? 'text-amber-700' : 'text-slate-500'}`}>已选择 {selected.length} 个子目录，最多还能添加 {remainingSlots} 个项目。{overLimit && '请减少勾选后再添加。'}</p>}
    <footer className="mt-4 flex justify-end gap-2">
      <Button type="button"  onClick={onClose}>取消</Button>
      <Button variant="primary" type="button"
        disabled={!confirmed || (selected !== null && (!selected.length || overLimit))} onClick={() => {
          if (!confirmed || !listing) return;
          if (selected !== null && onSelectMany) {
            if (!selected.length || overLimit) return;
            onSelectMany(listing.directories.filter(entry => selected.includes(entry.path)).map(entry => entry.path));
          } else onSelect(listing.path);
        }}>{selected === null ? '选择此目录' : `添加选中目录（${selected.length}）`}</Button>
    </footer>
  </dialog>;
}
