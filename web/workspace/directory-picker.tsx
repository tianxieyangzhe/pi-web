import { ErrorToast } from './conversation/error-toast';
import {Button} from '../components/button';
import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,Folder,FolderPlus,X} from 'lucide-react';
import {workspaceApi} from '../api/workspace-client';
import {settingsInput,settingsLabel} from './settings-page';
import type {DirectoryListing} from '../../src/application/ports/workspace';
export function DirectoryPicker({ onSelect, onClose, onSelectMany, remainingSlots = 32 }: { onSelect: (path: string) => void; onClose: () => void; onSelectMany?: (paths: string[]) => void; remainingSlots?: number }) {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [pathInput, setPathInput] = useState('');
  const [name,setName]=useState<string|null>(null);
  const [creating,setCreating]=useState(false);
  const [createError,setCreateError]=useState('');
  const pending=useRef(false);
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
  const hasRoom=(selected?.length??0)<remainingSlots;
  async function createDirectory(){
    if(!listing||!confirmed||!hasRoom||!name?.trim()||pending.current)return;
    pending.current=true;setCreating(true);setCreateError('');
    try {
      const result=await workspaceApi.createDirectory(listing.path,name);
      if(selected?.length&&onSelectMany){
        const paths=listing.directories.filter(item=>selected.includes(item.path)).map(item=>item.path);
        onSelectMany([...paths,result.path]);
      }else onSelect(result.path);
    }catch(cause){setCreateError(cause instanceof Error?cause.message:'无法创建目录，请重新查看父目录');}
    finally{pending.current=false;setCreating(false);}
  }
  function navigate(path: string) {
    setName(null);setCreateError('');
    setSelected(null);
    setListing(null);
    setPathInput(path);
    setLoading(true);
    setTarget({ path });
  }
  function toggle(path: string) {
    setSelected(current => current === null ? null : current.includes(path) ? current.filter(item => item !== path) : [...current, path]);
  }
  return <dialog ref={dialog} className="m-auto w-[min(44rem,90vw)] rounded-xl border border-slate-200 bg-white p-5 text-slate-700 shadow-xl backdrop:bg-slate-900/30" onClose={onClose} onCancel={event=>{if(creating||name!==null){event.preventDefault();if(!creating)setName(null);}}} aria-label="选择项目目录">
    <fieldset disabled={creating} className="min-w-0">
    <header className="mb-4 flex items-center justify-between">
      <h2 className="text-base font-semibold">选择项目目录</h2>
      <Button variant="ghost" size="icon" type="button" aria-label="关闭目录选择器" onClick={onClose}><X size={18}/></Button>
    </header>
    <form className="mb-3 flex items-end gap-2" onSubmit={event => { event.preventDefault(); if (pathInput.trim() && !loading) navigate(pathInput.trim()); }}>
      <label className={`${settingsLabel} min-w-0 flex-1`} htmlFor="workspace-directory-path">目录路径
        <input id="workspace-directory-path" type="text" value={pathInput} disabled={loading} autoComplete="off" spellCheck={false}
          placeholder="输入或粘贴绝对路径" onChange={event => { setName(null);setSelected(null); setPathInput(event.target.value); }}
          className={`${settingsInput} mt-2 font-mono`}/>
      </label>
      <Button variant="primary" type="submit" disabled={loading || !pathInput.trim()} >跳转</Button>
    </form>
    <div className="mb-3 flex items-center gap-2">
      <Button variant="ghost" size="icon" type="button" disabled={!listing?.parent || loading} onClick={() => listing?.parent && navigate(listing.parent)} aria-label="上一级目录"><ArrowLeft size={16}/></Button>
      <span className="min-w-0 flex-1 break-all font-mono text-xs">{listing?.path ?? (loading ? '正在读取目录…' : '请选择目录')}</span>
      <Button type="button" className="shrink-0" disabled={!confirmed||!hasRoom||name!==null} onClick={()=>{setName('');setCreateError('');}}><FolderPlus size={15}/>新建目录</Button>
      {onSelectMany && <Button type="button" className="shrink-0" disabled={!confirmed || !listing?.directories.length}
        selected={allSelected} onClick={() => listing && setSelected(allSelected ? [] : listing.directories.map(entry => entry.path))}>
        {allSelected ? '取消全选' : '全选子目录'}
      </Button>}
    </div>
    {name!==null&&<form className="mb-3 grid gap-2" onSubmit={event=>{event.preventDefault();void createDirectory();}}>
      <label className={`${settingsLabel} flex items-center gap-3`}>目录名称
        <input autoFocus autoComplete="off" className={`${settingsInput} min-w-0 flex-1`} value={name} placeholder="输入新目录名称" onChange={event=>{setName(event.target.value);setCreateError('');}}/>
      </label>
      <p className="text-xs text-slate-500">将在当前目录下立即创建，取消保存也会保留目录。</p>
      {createError&&<p role="alert" className="text-sm text-red-600">{createError}</p>}
    </form>}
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
      <Button type="button" onClick={()=>name===null?onClose():setName(null)}>取消</Button>
      {name!==null?<Button variant="primary" type="button" disabled={!confirmed||!name.trim()||!hasRoom} onClick={()=>void createDirectory()}>{creating?'正在创建…':selected?.length?`创建并添加（${selected.length+1}）`:'创建并选择'}</Button>:<Button variant="primary" type="button"
        disabled={!confirmed || (selected !== null && (!selected.length || overLimit))} onClick={() => {
          if (!confirmed || !listing) return;
          if (selected !== null && onSelectMany) {
            if (!selected.length || overLimit) return;
            onSelectMany(listing.directories.filter(entry => selected.includes(entry.path)).map(entry => entry.path));
          } else onSelect(listing.path);
        }}>{selected === null ? '选择此目录' : `添加选中目录（${selected.length}）`}</Button>}
    </footer>
    </fieldset>
  </dialog>;
}
