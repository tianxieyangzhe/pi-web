import {useEffect,useRef,useState} from 'react';
import {Button} from '../../components/button';
import {api} from '../../api/client';
import type {Agent,Project} from '../../domain/models';
import type {WorkspaceRecord} from '../../../src/domain/workspace';
import {SettingsPage,settingsInput,settingsTextarea,settingsSelect,settingsLabel} from '../settings-page';
export type RoleTarget={kind?:'project';resource?:Agent;creationSource?:import('../../../src/domain/assistant').AssistantSource};
export function RoleEditor({target,projects,workspaces,onClose,onSaved}:{target:RoleTarget;projects:Project[];workspaces:WorkspaceRecord[];onClose:()=>void;onSaved:(agent:Agent)=>void}){
 const current=target.resource,source=current?.source??target.creationSource;
 const [name,setName]=useState(current?.name??''),[description,setDescription]=useState(current?.description??''),[owner,setOwner]=useState(source?.kind==='project'?`p:${source.projectId}`:source?.kind==='workspace'?`w:${source.workspaceId}`:current?.scope==='builtin'?'':'general'),[mode,setMode]=useState<'inherit'|'replace'>(current?current.promptMode==='inherit'?'inherit':'replace':source?'inherit':'replace'),[text,setText]=useState(current?.basePrompt??''),[busy,setBusy]=useState(false),[reading,setReading]=useState(false),[error,setError]=useState('');
 const [selectedProjects,setSelectedProjects]=useState<string[]|null>(source?.kind==='workspace'?source.projectIds:null);
 const owningWorkspace=workspaces.find(w=>`w:${w.id}`===owner);
 const fileInput=useRef<HTMLInputElement>(null),uploadId=useRef(0),pending=useRef(false);
 useEffect(()=>()=>{++uploadId.current;},[]);
 async function importFile(file:File){
  const sequence=++uploadId.current;setReading(true);setError('');
  try{
   if(file.size>262144)throw Error('提示词文件不能超过256KiB');
   const content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
   if(!content.trim()||content.includes('\0'))throw Error('请选择包含有效提示词的UTF-8文本文件');
   if(sequence===uploadId.current)setText(content);
  }catch(cause){if(sequence===uploadId.current)setError(cause instanceof TypeError?'文件不是有效的UTF-8文本':cause instanceof Error?cause.message:'文件读取失败');}
  finally{if(sequence===uploadId.current)setReading(false);}
 }
 async function save(){
  if(pending.current||reading)return;pending.current=true;setBusy(true);setError('');
  try{
   const value=current?await api.updateAgent(current.id,{name,description,promptMode:mode,basePrompt:mode==='replace'?text:'',...(owningWorkspace&&!current.isScopeDefault?{projectIds:selectedProjects}:{}),writeETag:current.writeToken}):await api.createAgent({name,description,source:owner==='general'?null:owner.startsWith('p:')?{kind:'project',projectId:owner.slice(2)}:{kind:'workspace',workspaceId:owner.slice(2),projectIds:selectedProjects},promptMode:mode,basePrompt:mode==='replace'?text:''});
   window.dispatchEvent(new Event('roles-updated'));onSaved(value);
  }catch(cause){setError(cause instanceof Error?cause.message:'保存失败');}
  finally{pending.current=false;setBusy(false);}
 }
 const locked=busy||reading;
 return <SettingsPage fullWidth kind="Assistant" title={current?'编辑助手':'新增助手'} busy={locked} onClose={onClose}>
  <form className="max-w-3xl space-y-5" onSubmit={event=>{event.preventDefault();void save();}}>
   <label className={settingsLabel}>名称<input className={settingsInput} value={name} maxLength={120} disabled={locked||current?.readOnly||current?.isScopeDefault} onChange={e=>setName(e.target.value)}/></label>
   <label className={settingsLabel}>说明<textarea className={settingsTextarea} value={description} maxLength={2000} disabled={locked||current?.readOnly} onChange={e=>setDescription(e.target.value)}/></label>
   <label className={settingsLabel}>所属范围<select className={settingsSelect} disabled={locked||!!current||!!target.creationSource} value={owner} onChange={e=>{setOwner(e.target.value);setSelectedProjects(null);if(!current)setMode(e.target.value==='general'?'replace':'inherit');}}><option value="general">通用型（无归属）</option>{current?.scope==='builtin'&&<option value="">内置助手</option>}<optgroup label="独立项目">{projects.filter(p=>p.status==='active').map(p=><option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</optgroup><optgroup label="工作区">{workspaces.map(w=><option key={w.id} value={`w:${w.id}`}>{w.name}</option>)}</optgroup></select></label>
   {owningWorkspace&&<fieldset disabled={locked||current?.readOnly||current?.isScopeDefault} className="space-y-3"><legend className={`${settingsLabel} mb-2`}>包含项目</legend><label className={`${settingsLabel} flex items-center gap-2`}><input type="checkbox" checked={selectedProjects===null} onChange={e=>setSelectedProjects(e.target.checked?null:owningWorkspace.projects.map(p=>p.id))}/>全部项目（包含后续新增项目）</label>{owningWorkspace.projects.map(project=><label key={project.id} className={`${settingsLabel} flex items-center gap-2`}><input type="checkbox" checked={selectedProjects===null||selectedProjects.includes(project.id)} onChange={e=>setSelectedProjects(e.target.checked?[...(selectedProjects??owningWorkspace.projects.map(p=>p.id)),project.id].filter((id,index,ids)=>ids.indexOf(id)===index):(selectedProjects??owningWorkspace.projects.map(p=>p.id)).filter(id=>id!==project.id))}/>{project.name}</label>)}{selectedProjects?.length===0&&<p className="text-xs text-amber-700">请至少选择一个项目。</p>}</fieldset>}
   {owner.startsWith('p:')&&<p className="text-xs text-slate-500">包含项目：{projects.find(p=>`p:${p.id}`===owner)?.name}（固定为所属项目）</p>}
   {!current?.readOnly&&<section aria-label="系统提示词方式" className="space-y-3 border-t border-slate-100 pt-5"><h2 className="text-sm font-medium text-slate-700">系统提示词</h2><Button type="button" aria-pressed={mode==='replace'} disabled={locked||owner==='general'} onClick={()=>setMode(mode==='replace'?'inherit':'replace')}>替换系统提示词：{mode==='replace'?'已开启':'已关闭'}</Button></section>}
   {owner==='general'&&!current?.readOnly&&<p className="text-xs text-slate-500">通用型助手使用完整提示词，需保持此开关开启。</p>}
   {!current?.readOnly&&mode==='replace'&&<div className="space-y-3">
    <label className={settingsLabel}>完整系统提示词<textarea className={settingsTextarea} rows={16} value={text} disabled={locked} onChange={e=>setText(e.target.value)} placeholder="输入此助手使用的完整系统提示词"/></label>
    <input ref={fileInput} type="file" className="hidden" accept=".txt,.md,.markdown,.xml,.json,.yaml,.yml,text/*" disabled={locked} onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void importFile(file);}}/>
    <Button type="button" disabled={locked} onClick={()=>fileInput.current?.click()}>{reading?'读取中…':'上传提示词文件'}</Button>
    <p className="text-xs text-slate-500">上传UTF-8文本文件会替换当前正文，可继续编辑。提示词仅使用你提供的内容，工具仍按会话配置提供。</p>
   </div>}
   {mode==='inherit'&&!current?.readOnly&&<p className="text-xs text-slate-500">项目说明和系统地图在所属项目或工作区设置中编辑。</p>}
   {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
   <div className="flex justify-end gap-2"><Button type="button" disabled={locked} onClick={onClose}>返回</Button>{!current?.readOnly&&<Button variant="primary" type="submit" disabled={locked||!name.trim()||!owner||!!owningWorkspace&&selectedProjects?.length===0||mode==='replace'&&!text.trim()}>{busy?'保存中…':'保存助手'}</Button>}</div>
  </form>
 </SettingsPage>;
}
