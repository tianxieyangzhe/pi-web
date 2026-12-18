import {LoaderCircle} from 'lucide-react';
import {Button} from '../components/button';
import {ErrorToast} from './conversation/error-toast';
import {settingsLabel,settingsSelect,settingsTextarea} from './settings-page';
import type {ContentNode} from '../../src/domain/assistant';
import type {PromptTarget} from '../../src/application/prompt-settings-service';
import type {PromptSettings} from './use-prompt-settings';
export {usePromptSettings} from './use-prompt-settings';

const labels:Record<ContentNode['tag'],string>={architecture:'系统地图',description:'定位说明',relationships:'关系',responsibilities:'职责',constraints:'限制',instructions:'行为指令'};
function contentText(nodes:ContentNode[],nested=false):string{
 return nodes.map(node=>{const body=node.children.length?contentText(node.children,true):node.text;return nodes.length===1&&!nested?body:`## ${labels[node.tag]}\n${body}`;}).join('\n\n');
}
const running=(status:string)=>['queued','running','cancelling'].includes(status);
function ContentTarget({settings,target,title,description,nodes,onChange,dirty}:{settings:PromptSettings;target:PromptTarget;title:string;description:string;nodes:ContentNode[];onChange:(nodes:ContentNode[])=>void;dirty:boolean}){
 const jobs=settings.jobs.filter(job=>job.referenceAssistantId===settings.view?.referenceAssistantId&&job.target.kind===target.kind&&(job.target.kind!=='project'||target.kind==='project'&&job.target.projectId===target.projectId));
 const job=jobs.toSorted((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];
 const active=settings.generating||settings.jobs.some(job=>running(job.status));
 const isRunning=job&&running(job.status);
 return <section className="min-w-0 space-y-4" aria-label={title}>
  <header className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-medium text-slate-800">{title}</h2><span className={`text-xs ${dirty?'text-amber-700':'text-slate-400'}`}>{dirty?'未保存修改':nodes.length?'已保存内容':'可留空'}</span></div><p className="text-xs leading-6 text-slate-500">{description}</p></header>
  <label className={settingsLabel}>内容<textarea className={`${settingsTextarea} mt-2`} rows={3} value={contentText(nodes)} disabled={!settings.view||settings.busy} onChange={event=>onChange(event.target.value?[{tag:target.kind==='architecture'?'architecture':'description',text:event.target.value,children:[]}]:[])} placeholder="填写你希望助手记住的内容，也可写明修改要求后点击“整理文字”。留空即可省略，不会自动补充。"/></label>
  {(nodes.length>1||nodes.some(node=>node.children.length>0))&&<p className="text-xs leading-6 text-slate-500">已有多个标签的内容在此完整展示；修改正文后将合并为 {target.kind==='architecture'?'<architecture>':'<description>'}，未修改则保留原标签。</p>}
  <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
   <div className="flex flex-wrap items-center gap-3"><Button type="button" disabled={active||settings.busy||settings.stale||!contentText(nodes).trim()} onClick={()=>void settings.generate(target)}>{isRunning&&<LoaderCircle className="animate-spin"/>}{isRunning?'正在整理':'整理文字'}</Button><span className="text-xs leading-5 text-slate-500">仅按你的输入整理，不读取项目；结果由你选择使用</span></div>
   {job&&<div role="status" aria-live="polite" className="space-y-3 text-xs leading-6 text-slate-600">
    {isRunning?<div className="flex flex-wrap items-center gap-3"><span>{job.progress}</span><Button type="button" disabled={job.status==='cancelling'} onClick={()=>void settings.cancel(job.id)}>{job.status==='cancelling'?'正在取消':'取消整理'}</Button></div>:job.status==='succeeded'?<>
     <p>{settings.appliedJobs[job.id]?'整理结果已使用，可继续编辑或保存。':job.needsReload?'配置已变化，请重新打开设置。':'整理已完成，原输入保持不变。请查看结果后决定是否使用。'}</p>
     {job.result&&!settings.appliedJobs[job.id]&&<details><summary className="cursor-pointer text-slate-700">查看整理结果</summary><pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3 font-sans text-xs leading-6 [overflow-wrap:anywhere]">{contentText(job.result)}</pre><div className="mt-3"><Button type="button" disabled={job.needsReload||settings.stale||settings.busy} onClick={()=>{if(window.confirm('使用整理结果替换当前正文？替换后仍需保存助手。'))settings.applyResult(job);}}>使用整理结果</Button></div></details>}
    </>:<p>{job.status==='cancelled'?'已取消，输入内容已保留。':job.error?.message??'整理失败，输入内容已保留。请重试。'}</p>}
   </div>}
  </div>
 </section>;
}

export function PromptSettingsPreview({settings}:{settings:PromptSettings}){
 const {content,status,error}=settings.preview;
 const dirty=Object.keys(settings.changes).length>0;
 return <aside id="assistant-prompt-preview" className="flex min-h-80 min-w-0 flex-col bg-slate-50 lg:h-full lg:min-h-0" aria-label="完整系统提示词预览">
  <header className="shrink-0 space-y-2 border-b border-slate-200 p-5 sm:px-8"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-sm font-medium">完整系统提示词预览</h2><span className="text-xs text-slate-500">{Object.keys(settings.changes).length?'未保存草稿':'已保存配置'}</span></div><div className="flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 break-all text-xs text-slate-500">{settings.view?.assistant.name??'读取当前助手…'}</p><a href="#assistant-extra-content" className="text-xs text-emerald-700 underline underline-offset-4 lg:hidden">返回编辑</a></div>
   <div role="status" aria-live="polite" className="flex items-center gap-2 text-xs text-slate-500">{status==='loading'?<><LoaderCircle size={14} className="animate-spin"/>{content===null?'正在读取预览…':'上次预览，正在更新…'}</>:status==='error'?<span className="text-amber-700">{content===null?'预览暂不可用':'上次预览，更新失败'}</span>:<span>完整提示词 · 只读</span>}</div>
   {status==='error'&&<div className="space-y-2"><p className="break-words text-xs leading-5 text-red-700">{error}</p>{!settings.stale&&<Button type="button" onClick={settings.refreshPreview}>重试预览</Button>}</div>}
  </header>
  <pre aria-busy={status==='loading'} className="m-0 min-h-0 flex-1 overflow-auto whitespace-pre-wrap p-5 font-mono text-xs leading-6 [overflow-wrap:anywhere] sm:p-8">{content??(status==='loading'?'正在读取…':'暂无可用预览')}{status==='ready'&&content===''?'系统提示词为空':''}</pre>
  <p className="shrink-0 border-t border-slate-200 px-5 py-3 text-xs leading-5 text-slate-500 sm:px-8">以助手范围内首个项目作为示例；实际运行目录在创建会话时选择。</p>
  {settings.view&&!settings.view.assistant.readOnly&&settings.view.assistant.promptMode==='inherit'&&<footer className="shrink-0 space-y-3 border-t border-slate-200 bg-white p-5 sm:px-8"><div className="flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 break-all text-xs leading-6 text-slate-600">{dirty?'有未保存修改':'没有未保存修改'} · {settings.view.assistant.name}</p><div className="flex items-center gap-2"><Button type="button" disabled={settings.busy||!dirty} onClick={settings.discardChanges}>还原</Button><Button type="button" variant="primary" disabled={settings.busy||settings.stale||!dirty} onClick={()=>void settings.save()}>{settings.busy&&<LoaderCircle className="animate-spin"/>}{settings.busy?'保存中…':'保存助手'}</Button></div></div>{settings.notice&&<p role="status" className="text-xs leading-6 text-emerald-700">{settings.notice}</p>}</footer>}
 </aside>;
}

export function PromptSettingsPanel({settings,projects,workspace=false,onEditAssistant,resourceDirty=false}:{settings:PromptSettings;projects:Array<{id:string;name:string}>;workspace?:boolean;onEditAssistant?:()=>void;resourceDirty?:boolean}){
 if(!settings.base)return null;
 const view=settings.view,active=settings.jobs.find(job=>running(job.status));
 const otherTask=active&&(active.referenceAssistantId!==view?.referenceAssistantId||active.target.kind==='project'&&workspace&&active.target.projectId!==settings.selectedProjectId);
 const selected=projects.find(project=>project.id===settings.selectedProjectId);
 const changedProjects=settings.changes.projects??[],mapDirty=settings.changes.workspaceContent!==undefined;
 const changedSummary=[...(mapDirty?['系统地图']:[]),...(changedProjects.length?[`${changedProjects.length}个项目说明`]:[])].join('、');
 return <section id="assistant-extra-content" className="mt-6 min-w-0 space-y-6 border-t border-slate-100 pt-6" aria-label="额外内容设置">
  <ErrorToast message={settings.error} onDismiss={settings.clearError}/>
  <a href="#assistant-prompt-preview" className="text-xs text-emerald-700 underline underline-offset-4 lg:hidden">查看完整预览</a>
  {view?.assistant.promptMode!=='replace'&&<details className="text-xs leading-6 text-slate-500"><summary className="cursor-pointer text-slate-700">标签用途与填写建议</summary><div className="mt-3 space-y-3"><p><code>&lt;workspace&gt;</code>、<code>&lt;project&gt;</code>：应用按已保存配置提供名称、目录和会话主从关系，无需手写。主从只用于定位，不代表业务依赖。</p><p>以下标签均可选，写什么、写多少和何时更新由你决定；建议不会自动加入提示词。</p><ul className="list-disc space-y-1 pl-5"><li><code>&lt;architecture&gt;</code>：可写系统组成或整体说明。</li><li><code>&lt;relationships&gt;</code>：可写你需要说明的项目或组件关系。</li><li><code>&lt;description&gt;</code>：可写简要背景与定位。</li><li><code>&lt;responsibilities&gt;</code>：可写职责与边界。</li><li><code>&lt;constraints&gt;</code>：可写需要遵守的限制。</li><li><code>&lt;instructions&gt;</code>：可写希望助手执行的行为。</li></ul><p>本页工作区内容放入 <code>&lt;architecture&gt;</code>，项目内容放入 <code>&lt;description&gt;</code>。可在正文中自行组织要求，无需填写全部类别。内容可留空；应用不自动分析项目、补全说明或维护内容的完整性。</p></div></details>}
  {settings.generating&&<p role="status" className="flex items-center gap-2 text-xs text-slate-500"><LoaderCircle size={14} className="animate-spin"/>正在提交整理请求…</p>}
  {settings.hasUnsavedDrafts&&!changedSummary&&<p className="text-xs leading-6 text-amber-700">其他助手还有未保存草稿，可切换回对应助手继续编辑和保存。</p>}
  {resourceDirty&&<p role="status" className="rounded-lg bg-amber-50 p-3 text-xs leading-6 text-amber-800">资源信息有未保存修改。此处仍按已保存的项目配置编辑和预览。</p>}
  {otherTask&&active&&<div role="status" aria-live="polite" className="space-y-2 rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-xs leading-6 text-emerald-900"><div className="flex flex-wrap items-center justify-between gap-3"><span className="flex min-w-0 items-center gap-2"><LoaderCircle size={14} className="shrink-0 animate-spin"/><span className="break-all">{view?.candidates.find(agent=>agent.id===active.referenceAssistantId)?.name??'其他助手'} · {active.target.kind==='architecture'?'系统地图':projects.find(project=>active.target.kind==='project'&&project.id===active.target.projectId)?.name??'项目说明'}</span></span><Button type="button" disabled={active.status==='cancelling'} onClick={()=>void settings.cancel(active.id)}>{active.status==='cancelling'?'正在取消':'取消整理'}</Button></div><p>{active.progress}</p></div>}
  {!view?<div className="space-y-3 text-xs text-slate-500"><p>正在读取助手配置…</p>{settings.error&&<Button type="button" onClick={()=>void settings.reload()}>重新读取</Button>}</div>:view.assistant.readOnly?<div className="space-y-3"><h3 className="text-sm font-medium">默认助手 · 只读</h3><p className="text-xs leading-6 text-slate-500">{workspace?'默认提示词随已保存的工作区名称、项目成员和目录动态装配。':'默认提示词按已保存的项目配置动态装配。'}无需手动填充。需要自定义时，请新建助手。</p><Button type="button" onClick={()=>void settings.reload()}>刷新查看</Button></div>:view.assistant.promptMode==='replace'?<div className="space-y-3"><h3 className="text-sm font-medium">当前使用完整替换提示词</h3><p className="text-xs leading-6 text-slate-500">系统地图与项目说明不参与当前提示词。可以编辑完整正文，或关闭替换后使用额外内容。</p>{onEditAssistant&&<Button type="button" onClick={onEditAssistant}>编辑完整提示词</Button>}</div>:<>
   {workspace&&<ContentTarget settings={settings} target={{kind:'architecture'}} title="系统地图" description="按需填写你希望助手了解的整体背景或项目关系；内容由你定义，可留空。" nodes={settings.changes.workspaceContent??view.workspaceContent} onChange={settings.setWorkspace} dirty={mapDirty}/>}
   {workspace&&<div className="border-t border-slate-100 pt-5"><label className={settingsLabel}>编辑项目说明<select className={`${settingsSelect} mt-2`} value={selected?.id??''} disabled={settings.busy} onChange={event=>settings.setSelectedProjectId(event.target.value||null)}><option value="">请选择项目</option>{projects.map(project=>{const dirty=changedProjects.some(p=>p.projectId===project.id),updating=settings.jobs.some(job=>job.referenceAssistantId===view.referenceAssistantId&&job.target.kind==='project'&&job.target.projectId===project.id&&running(job.status));return <option key={project.id} value={project.id}>{project.name}{updating?' · 更新中':dirty?' · 未保存':''}</option>;})}</select></label>{!selected&&<p className="mt-3 text-xs leading-6 text-slate-500">选择一个项目，只查看和编辑它的说明。切换会保留输入内容。</p>}</div>}
   {(workspace?(selected?[selected]:[]):projects).map(project=><ContentTarget key={project.id} settings={settings} target={{kind:'project',projectId:project.id}} title={`项目说明 · ${project.name}`} description="按需填写背景、职责或约束；内容由你定义，应用不会自动调查或补全。" nodes={settings.projectContent(project.id)} onChange={nodes=>settings.setProject(project.id,nodes)} dirty={changedProjects.some(p=>p.projectId===project.id)}/>)}
  </>}
  {settings.stale&&<p role="alert" className="text-xs leading-6 text-amber-700">助手或项目配置已变化，草稿已保留。请复制需要保留的内容，再重新打开设置。</p>}
 </section>;
}
