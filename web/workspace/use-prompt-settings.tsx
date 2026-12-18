import {useEffect,useRef,useState} from 'react';
import {Button} from '../components/button';
import {subscribeApplicationResource} from '../api/application-events';
import {randomUUID} from '../api/random-uuid';
import {settingsLabel,settingsSelect} from './settings-page';
import type {ContentNode} from '../../src/domain/assistant';
import type {GenerationView,PromptChanges,PromptSettingsView,PromptTarget} from '../../src/application/prompt-settings-service';

class PromptRequestError extends Error {
 constructor(message:string,readonly code?:string){super(message);}
}
async function request<T>(url:string,method='GET',body?:unknown,key?:string,signal?:AbortSignal):Promise<T>{
 const response=await fetch(url,{method,signal,cache:'no-store',headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(key?{'idempotency-key':key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const json=await response.json();
 if(!response.ok)throw new PromptRequestError(json.error?.message??'操作失败',json.error?.code);
 return json.data;
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const hasChanges=(changes:PromptChanges)=>Object.keys(changes).length>0;
type Draft={view:PromptSettingsView;changes:PromptChanges};
type Preview={content:string|null;status:'loading'|'ready'|'error';error:string};
function projectNodes(view:PromptSettingsView,changes:PromptChanges,id:string){
 return changes.projects?.find(p=>p.projectId===id)?.content??view.projectContents.find(p=>p.projectId===id)?.content??[];
}
function remainingChanges(latest:Draft,saved:PromptSettingsView,submitted:PromptChanges):PromptChanges{
 const next:PromptChanges={};
 const workspaceContent=latest.changes.workspaceContent??latest.view.workspaceContent;
 if((submitted.workspaceContent!==undefined||latest.changes.workspaceContent!==undefined)&&!same(workspaceContent,submitted.workspaceContent)&&!same(workspaceContent,saved.workspaceContent))next.workspaceContent=workspaceContent;
 const ids=new Set([...(latest.changes.projects??[]),...(submitted.projects??[])].map(p=>p.projectId));
 const projects=[...ids].flatMap(projectId=>{const content=projectNodes(latest.view,latest.changes,projectId),posted=submitted.projects?.find(p=>p.projectId===projectId);return posted&&same(content,posted.content)||same(content,saved.projectContents.find(p=>p.projectId===projectId)?.content??[])?[]:[{projectId,content}];});
 if(projects.length)next.projects=projects;
 return next;
}

export function usePromptSettings(kind:'project'|'workspace',id:string|undefined){
 const base=id?`/api/${kind==='project'?'projects':'workspaces'}/${encodeURIComponent(id)}/prompt-settings`:null;
 const [view,setView]=useState<PromptSettingsView|null>(null),[changes,setChanges]=useState<PromptChanges>({});
 const [selectedProjectId,setSelectedProjectId]=useState<string|null>(null);
 const [candidates,setCandidates]=useState<PromptSettingsView['candidates']>([]);
 const [jobs,setJobs]=useState<GenerationView[]>([]),[busy,setBusy]=useState(false),[generating,setGenerating]=useState(false);
 const [appliedJobs,setAppliedJobs]=useState<Record<string,boolean>>({});
 const [error,setError]=useState(''),[stale,setStale]=useState(false),[notice,setNotice]=useState('');
 const [preview,setPreview]=useState<Preview>({content:null,status:'loading',error:''}),[previewRetry,setPreviewRetry]=useState(0);
 const drafts=useRef(new Map<string,Draft>()),reference=useRef<string|undefined>(undefined);
 const current=useRef(view),draft=useRef(changes),scope=useRef(base),readId=useRef(0),previewId=useRef(0);
 const generationPending=useRef(false),savePending=useRef(false);
 scope.current=base;current.current=view;draft.current=changes;
 function show(next:PromptSettingsView,nextChanges:PromptChanges){
  current.current=next;draft.current=nextChanges;setView(next);setChanges(nextChanges);
 }
 function edit(next:PromptChanges){
  if(!current.current||current.current.assistant.readOnly||current.current.assistant.promptMode==='replace')return;
  draft.current=next;drafts.current.set(current.current.referenceAssistantId,{view:current.current,changes:next});
  setChanges(next);setNotice('');
 }
 function report(cause:unknown){
  setError(cause instanceof Error?cause.message:'操作失败');
  if(cause instanceof PromptRequestError&&['WRITE_CONFLICT','ASSISTANT_UNAVAILABLE','SCOPE_MISMATCH'].includes(cause.code??''))setStale(true);
 }
 async function load(selected?:string,explicit=false){
  if(!base)return;const sequence=++readId.current;
  try{
   const next=await request<PromptSettingsView>(base+(selected?`?referenceAssistantId=${encodeURIComponent(selected)}`:''));
   if(sequence!==readId.current||scope.current!==base)return;
   const cached=drafts.current.get(next.referenceAssistantId);
   const conflicted=!!cached&&hasChanges(cached.changes)&&(cached.view.referenceToken!==next.referenceToken||cached.view.scopeDefaultToken!==next.scopeDefaultToken);
   reference.current=next.referenceAssistantId;setCandidates(next.candidates);
   const nextView=conflicted&&!explicit?cached!.view:next,nextChanges=cached?.changes??{};
   drafts.current.set(next.referenceAssistantId,{view:nextView,changes:nextChanges});show(nextView,nextChanges);setStale(conflicted&&!explicit);
   if(explicit){setError('');setNotice(hasChanges(nextChanges)?'已读取最新配置，草稿已保留，请核对后保存。':'已读取最新配置。');}
  }catch(cause){if(sequence===readId.current&&scope.current===base)report(cause);}
 }
 useEffect(()=>{
  scope.current=base;
  reference.current=undefined;current.current=null;draft.current={};drafts.current.clear();
  setView(null);setCandidates([]);setChanges({});setJobs([]);setBusy(false);setGenerating(false);setError('');setNotice('');setStale(false);
  setAppliedJobs({});setSelectedProjectId(null);setPreview({content:null,status:'loading',error:''});
  generationPending.current=false;savePending.current=false;++previewId.current;
  if(!base)return;
  void load();
  const stop=subscribeApplicationResource<PromptSettingsView>(base,()=>{void load(reference.current);},setError);
  const stopJobs=subscribeApplicationResource<GenerationView[]>(base+'/generations',value=>{if(scope.current===base)setJobs(value);},setError);
  const beforeUnload=(event:BeforeUnloadEvent)=>{if([...drafts.current.values()].some(entry=>hasChanges(entry.changes))){event.preventDefault();event.returnValue='';}};
  window.addEventListener('beforeunload',beforeUnload);
  return()=>{stop();stopJobs();window.removeEventListener('beforeunload',beforeUnload);++readId.current;++previewId.current;scope.current=null;};
 },[base]);
 function projectContent(projectId:string){return view?projectNodes(view,changes,projectId):[];}
 function setProject(projectId:string,content:ContentNode[]){
  if(!current.current)return;
  const next={...draft.current};
  const projects=(next.projects??[]).filter(p=>p.projectId!==projectId);
  if(!same(content,current.current.projectContents.find(p=>p.projectId===projectId)?.content??[]))projects.push({projectId,content});
  if(projects.length)next.projects=projects;else delete next.projects;
  edit(next);
 }
 function setWorkspace(content:ContentNode[]){
  if(!current.current)return;const next={...draft.current};
  if(same(content,current.current.workspaceContent))delete next.workspaceContent;else next.workspaceContent=content;
  edit(next);
 }
 function targetContent(target:PromptTarget){
  const selected=current.current;if(!selected)return [];
  return target.kind==='project'?projectNodes(selected,draft.current,target.projectId):draft.current.workspaceContent??selected.workspaceContent;
 }
 function applyResult(job:GenerationView){
  if(job.referenceAssistantId!==current.current?.referenceAssistantId||!job.result||job.needsReload||stale){setError('当前助手或项目已变化，请重新打开设置。');return;}
  if(job.target.kind==='project')setProject(job.target.projectId,job.result);else setWorkspace(job.result);
  setAppliedJobs(previous=>({...previous,[job.id]:true}));
 }
 useEffect(()=>{
  if(!base||!view)return;const sequence=++previewId.current;
  if(stale){setPreview(previous=>({...previous,status:'error',error:'配置已变化，请保留需要的内容，再重新打开设置。'}));return;}
  const controller=new AbortController();setPreview(previous=>({...previous,status:'loading',error:''}));
  const timer=setTimeout(()=>{
   void request<{systemPrompt:string}>(base+'/preview','POST',{referenceAssistantId:view.referenceAssistantId,referenceToken:view.referenceToken,scopeDefaultToken:view.scopeDefaultToken,...(hasChanges(changes)?{draftChanges:changes}:{})},undefined,controller.signal)
    .then(value=>{if(sequence===previewId.current&&scope.current===base)setPreview({content:value.systemPrompt,status:'ready',error:''});})
    .catch(cause=>{if(sequence===previewId.current&&scope.current===base&&!controller.signal.aborted){setPreview(previous=>({...previous,status:'error',error:cause instanceof Error?cause.message:'无法读取预览'}));if(cause instanceof PromptRequestError&&cause.code==='WRITE_CONFLICT')setStale(true);}});
  },250);
  return()=>{clearTimeout(timer);controller.abort();};
 },[base,view,changes,stale,previewRetry]);
 async function save(){
  const selected=current.current,submitted=draft.current;
  if(!selected||!base||savePending.current||stale||selected.assistant.readOnly||!hasChanges(submitted))return;
  savePending.current=true;setBusy(true);setError('');setNotice('');
  try{
   const next=await request<PromptSettingsView>(base,'PUT',{referenceAssistantId:selected.referenceAssistantId,referenceToken:selected.referenceToken,scopeDefaultToken:selected.scopeDefaultToken,changes:submitted});
   if(scope.current!==base)return;
   const latest=drafts.current.get(selected.referenceAssistantId)??{view:selected,changes:submitted};
   const remaining=remainingChanges(latest,next,submitted);drafts.current.set(next.referenceAssistantId,{view:next,changes:remaining});
   if(reference.current===next.referenceAssistantId){++readId.current;show(next,remaining);setStale(false);setNotice(hasChanges(remaining)?'已保存本次提交，后续修改仍未保存。':`已保存到助手“${next.assistant.name}”。`);}
  }catch(cause){if(scope.current===base)report(cause);}
  finally{if(scope.current===base){savePending.current=false;setBusy(false);}}
 }
 async function generate(target:PromptTarget){
  const selected=current.current;
  if(!selected||!base||stale||selected.assistant.readOnly||selected.assistant.promptMode==='replace'||generationPending.current||jobs.some(job=>['queued','running','cancelling'].includes(job.status)))return;
  const content=targetContent(target);if(!content.some(node=>node.text.trim()||node.children.some(child=>child.text.trim())))return;
  generationPending.current=true;setGenerating(true);setError('');setNotice('');
  try{
   const job=await request<GenerationView>(base+'/generations','POST',{referenceAssistantId:selected.referenceAssistantId,referenceToken:selected.referenceToken,target,requirements:'仅整理当前草稿中用户提供的内容，落实其中明确的修改要求，保留原意和未要求修改的约束。不补充业务事实，不自行扩展范围，不调查项目，不保留要求修改正文的过程性话语。',currentDraft:content},randomUUID());
   if(scope.current===base)setJobs(items=>[job,...items.filter(item=>item.id!==job.id)]);
  }catch(cause){if(scope.current===base)report(cause);}
  finally{if(scope.current===base){generationPending.current=false;setGenerating(false);}}
 }
 function selectAssistant(assistantId:string){
  reference.current=assistantId;current.current=null;draft.current={};++previewId.current;
  setView(null);setChanges({});setError('');setNotice('');setStale(false);setSelectedProjectId(null);setPreview({content:null,status:'loading',error:''});
  void load(assistantId);
 }
 const selector=base?<label className={`${settingsLabel} min-w-44`}>当前助手<select className={`${settingsSelect} mt-2`} value={view?.referenceAssistantId??reference.current??''} disabled={busy||(!view&&!candidates.length)} onChange={event=>selectAssistant(event.target.value)}>{!view&&!candidates.length&&<option value="">读取中…</option>}{candidates.map(agent=><option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>:null;
 return {
  base,view,selector,selectAssistant,selectedProjectId,setSelectedProjectId,changes,projectContent,setProject,setWorkspace,
  preview,refreshPreview:()=>setPreviewRetry(value=>value+1),jobs,busy,generating,appliedJobs,stale,error,clearError:()=>setError(''),notice,
  save,generate,applyResult,reload:()=>load(reference.current,true),
  discardChanges(){if(current.current&&window.confirm('还原当前助手的额外内容到已保存状态？框内未保存的内容和修改要求将丢弃。')){const selected=current.current;drafts.current.set(selected.referenceAssistantId,{view:selected,changes:{}});draft.current={};setChanges({});setNotice('已还原为当前助手的已保存内容。');}},
  hasUnsavedDrafts:[...drafts.current.values()].some(entry=>hasChanges(entry.changes)),
  confirmLeave(resourceDirty=false){return !resourceDirty&&![...drafts.current.values()].some(entry=>hasChanges(entry.changes))||window.confirm('有未保存的修改，离开设置将丢弃这些内容。正在执行的更新任务会在后台继续。是否离开？');},
  cancel:async(jobId:string)=>{if(!base)return;try{const job=await request<GenerationView>(base+'/generations/'+jobId,'DELETE');if(scope.current===base)setJobs(items=>items.map(item=>item.id===job.id?job:item));}catch(cause){if(scope.current===base)report(cause);}}
 };
}
export type PromptSettings=ReturnType<typeof usePromptSettings>;
