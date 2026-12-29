import {RoleEditor} from '../roles/role-editor';
import {usePromptSettings,PromptSettingsPanel,PromptSettingsPreview} from '../prompt-settings';
import { ErrorToast } from '../conversation/error-toast';
import {Button} from '../../components/button';
import { randomUUID } from "../../api/random-uuid";
import {useEffect,useRef,useState} from 'react';
import {FolderPlus,Trash2} from 'lucide-react';
import {DirectoryPicker} from '../directory-picker';
import {SettingsPage,SettingsActions,SettingsSectionChoice,settingsInput,settingsLabel} from '../settings-page';
import type {WorkspaceConfiguration,WorkspaceRecord} from '../../../src/domain/workspace';
export function WorkspaceCreateView({workspace,onSave,onClose,onDelete}:{workspace?:WorkspaceRecord;onDelete:(workspace:WorkspaceRecord)=>Promise<void>;onSave:(body:WorkspaceConfiguration,key:string)=>Promise<void>;onClose:()=>void}) {
  const promptSettings=usePromptSettings('workspace',workspace?.id);
  const [section,setSection]=useState<'resource'|'assistant'>(workspace?'assistant':'resource');
 const [creatingAssistant,setCreatingAssistant]=useState(false);
 const [editingAssistant,setEditingAssistant]=useState<import('../roles/role-editor').RoleTarget['resource']>();
  const [name,setName]=useState(workspace?.name??''),[projects,setProjects]=useState<Array<{id?:string;rootPath:string}>>(workspace?.projects.map(({id,rootPath})=>({id,rootPath}))??[]),[picker,setPicker]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const unchanged=!!workspace&&name===workspace.name&&JSON.stringify(projects)===JSON.stringify(workspace.projects.map(({id,rootPath})=>({id,rootPath})));
  const key=useRef(randomUUID()),pending=useRef(false),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const changed=()=>{key.current=randomUUID();setError('');};
  async function save(){if(pending.current||unchanged)return;if(!promptSettings.confirmLeave())return;pending.current=true;setSaving(true);setError('');try{await onSave({name,projects},key.current);}catch(cause){if(mounted.current)setError(cause instanceof Error?cause.message:'无法保存工作区');}finally{pending.current=false;if(mounted.current)setSaving(false);}}
  async function deleteWorkspace(){
    if(!workspace||pending.current||!window.confirm(`删除工作区“${workspace.name}”？将一并删除成员关系、所属会话（含访客）、专属助手和相关授权记录。保留独立项目、磁盘文件及 Pi 历史。${promptSettings.hasUnsavedDrafts?'未保存的助手内容将丢弃。':''}`))return;
    pending.current=true;setSaving(true);setError('');
    try{await onDelete(workspace);}
    catch(cause){if(mounted.current)setError(cause instanceof Error?cause.message:'无法删除工作区');}
    finally{pending.current=false;if(mounted.current)setSaving(false);}
  }
  function addProjects(paths:string[]){
    if(!paths.length)return;
    if(projects.length+paths.length>32){setError('工作区最多支持32个项目，请减少选择后再添加');return;}
    changed();setProjects(items=>[...items,...paths.map(rootPath=>({rootPath}))]);setPicker(false);
  }
  function remove(index:number){changed();setProjects(items=>items.filter((_,i)=>i!==index));}
  const close=()=>{if(promptSettings.confirmLeave(workspace?!unchanged:!!name||projects.length>0))onClose();};
  const workspaceForm=<form onSubmit={event=>{event.preventDefault();if(name.trim()&&projects.length)void save();}}> <div className="mb-6 flex flex-wrap items-end gap-4"><label className={`${settingsLabel} min-w-48 flex-1`}>工作区名称<input className={`${settingsInput} mt-2`} value={name} maxLength={120} disabled={saving} onChange={event=>{changed();setName(event.target.value);}}/></label></div><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-medium">项目列表</h2><Button type="button"  disabled={saving||projects.length>=32} onClick={()=>setPicker(true)}><FolderPlus size={16}/>添加项目目录</Button></div><div className="overflow-x-auto rounded-lg border border-slate-200"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3 font-medium">项目名称</th><th className="p-3 font-medium">目录</th><th className="p-3 font-medium">操作</th></tr></thead><tbody>{projects.map((project,index)=><tr key={project.id??index} className="border-t border-slate-100"><td className="p-3 font-medium text-slate-700">{project.rootPath.split(/[\\/]/).filter(Boolean).at(-1)??project.rootPath}</td><td className="max-w-lg break-all p-3 font-mono text-xs text-slate-500">{project.rootPath}</td><td className="p-3"><div className="flex items-center gap-2"><Button variant="danger" size="icon" type="button" aria-label={`移除 ${project.rootPath}`} disabled={saving} onClick={()=>remove(index)} ><Trash2 size={15}/></Button></div></td></tr>)}{!projects.length&&<tr><td colSpan={3} className="p-10 text-center text-sm text-slate-400">点击“添加项目目录”，在弹窗中输入路径或浏览目录，会话创建时可以选择主项目。</td></tr>}</tbody></table></div><ErrorToast message={error} onDismiss={()=>setError('')}/><SettingsActions busy={saving} disabled={!name.trim()||!projects.length||unchanged} label="保存工作区" onClose={close}>{workspace&&<Button variant="danger" type="button" disabled={saving} onClick={()=>void deleteWorkspace()} className="mr-auto"><Trash2 size={14}/>删除工作区</Button>}</SettingsActions></form>;
  if((creatingAssistant||editingAssistant)&&workspace)return <RoleEditor target={editingAssistant?{resource:editingAssistant}:{creationSource:{kind:'workspace',workspaceId:workspace.id,projectIds:null}}} projects={[]} workspaces={[workspace]} onClose={()=>{setCreatingAssistant(false);setEditingAssistant(undefined);}} onSaved={agent=>{setCreatingAssistant(false);setEditingAssistant(undefined);promptSettings.selectAssistant(agent.id);}}/>;
 return <SettingsPage rightSide={workspace&&section==='assistant'?<PromptSettingsPreview settings={promptSettings}/>:undefined} kind="Workspace" title={workspace?section==='assistant'?'助手设置 · '+workspace.name:'工作区设置':'新建工作区'} busy={saving||promptSettings.busy} onClose={close}>{workspace&&<SettingsSectionChoice assistantFirst resourceLabel="工作区设置" value={section} onChange={setSection} disabled={saving||promptSettings.busy}/>}<div hidden={section!=='resource'}>{workspaceForm}</div>{workspace&&<div hidden={section!=='assistant'}><div className="flex flex-wrap items-end gap-3">{promptSettings.selector}<Button type="button" disabled={saving||promptSettings.busy} onClick={()=>setCreatingAssistant(true)}>新建助手</Button>{promptSettings.view&&!promptSettings.view.assistant.readOnly&&<Button type="button" disabled={saving||promptSettings.busy} onClick={()=>setEditingAssistant(promptSettings.view?.assistant)}>编辑助手</Button>}</div><PromptSettingsPanel resourceDirty={!unchanged} onEditAssistant={()=>setEditingAssistant(promptSettings.view?.assistant)} settings={promptSettings} projects={workspace.projects.filter(project=>{const source=promptSettings.view?.assistant.source;return source?.kind!=='workspace'||source.projectIds===null||source.projectIds.includes(project.id);})} workspace/></div>}{picker&&<DirectoryPicker onClose={()=>setPicker(false)} remainingSlots={32-projects.length} onSelectMany={addProjects} onSelect={rootPath=>addProjects([rootPath])}/>}</SettingsPage>;
}
