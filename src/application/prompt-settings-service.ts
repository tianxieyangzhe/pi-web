import {randomUUID} from 'node:crypto';
import {DomainError} from '@/domain/errors';
import {applicationPrompt,contentNodes,currentConfiguration,DEFAULT_ASSISTANT_ID,currentETag,type AssistantSource,type ContentNode} from '@/domain/assistant';
import type {Agent} from '@/domain/models';
import type {AgentRepositoryPort} from './ports/catalog';
import {assertAdminActor} from './user-actor';
import {exactFields} from './project-session-service';
import {validateSize} from './catalog-service';
export type PromptScope={kind:'project'|'workspace';id:string};
export type PromptChanges={workspaceContent?:ContentNode[];projects?:Array<{projectId:string;content:ContentNode[]}>};
export type PromptTarget={kind:'architecture'}|{kind:'project';projectId:string};
export type PromptContentInput={projects:Array<{id:string;name:string}>;target:PromptTarget;requirements:string;currentDraft:ContentNode[]};
export type GenerationView={id:string;referenceAssistantId:string;target:PromptTarget;status:'queued'|'running'|'cancelling'|'succeeded'|'failed'|'cancelled';createdAt:string;updatedAt:string;progress:string;result:ContentNode[]|null;error:{code:string;message:string}|null;needsReload:boolean};
export function createPromptSettingsService(d:{agents:AgentRepositoryPort;preview:(assistant:ReturnType<typeof currentConfiguration>,cwd:string,xml:string)=>Promise<string>;generate:(input:PromptContentInput,signal:AbortSignal,progress:(text:string)=>void)=>Promise<unknown>;changed?:(scope:PromptScope,kind:'settings'|'generations')=>void}){
 type Task={scope:PromptScope;view:GenerationView;token:string;key:string;digest:string;controller:AbortController};
 const tasks=new Map<string,Task>();const scopeKey=(s:PromptScope)=>`${s.kind}:${s.id}`;
 function source(s:PromptScope):AssistantSource{return s.kind==='project'?{kind:'project',projectId:s.id}:{kind:'workspace',workspaceId:s.id,projectIds:null};}
 function belongs(a:Agent,s:PromptScope){return s.kind==='project'?a.source?.kind==='project'&&a.source.projectId===s.id:a.source?.kind==='workspace'&&a.source.workspaceId===s.id;}
 function state(s:PromptScope,referenceId?:string){assertAdminActor();const resource=d.agents.scope(source(s)),agents=d.agents.list();const dedicated=agents.find(a=>belongs(a,s)&&a.isScopeDefault)??null;
  const reference=agents.find(a=>a.id===(referenceId??DEFAULT_ASSISTANT_ID));
  if(!reference||reference.id!==DEFAULT_ASSISTANT_ID&&!belongs(reference,s))throw new DomainError('NOT_FOUND','当前助手不存在',404,true);
  if(reference.status!=='active')throw new DomainError('ASSISTANT_UNAVAILABLE','当前助手已停用',409,true);
  if(reference.id===DEFAULT_ASSISTANT_ID&&(reference.name!=='默认'||reference.scope!=='builtin'||reference.promptMode!=='inherit'))throw new DomainError('ASSISTANT_CONFIGURATION_ERROR','默认助手配置无效',503,true);
  return {resource,reference,dedicated,referenceToken:currentETag({scope:s,resource,reference}),scopeDefaultToken:dedicated?currentETag(dedicated):null,candidates:agents.filter(a=>a.status==='active'&&(a.id===DEFAULT_ASSISTANT_ID||belongs(a,s))).map(view)};
 }
 function view(a:Agent){return {...a,readOnly:a.scope==='builtin',writeToken:currentETag(a),writeETag:currentETag(a)};}
 function settings(s:PromptScope,id?:string){const r=state(s,id);return {referenceAssistantId:r.reference.id,candidates:r.candidates,assistant:view(r.reference),workspaceContent:r.reference.workspaceContent,projectContents:r.reference.projectContents,referenceToken:r.referenceToken,scopeDefaultToken:r.scopeDefaultToken,scopeAssistantUnavailable:r.dedicated?.status==='disabled'};}
 function checked(s:PromptScope,body:Record<string,unknown>){if(typeof body.referenceAssistantId!=='string'||!body.referenceAssistantId)throw new DomainError('INVALID_INPUT','请选择当前助手',400,true);if(!Object.hasOwn(body,'referenceToken'))throw new DomainError('PRECONDITION_REQUIRED','缺少当前助手凭据',428,true);const r=state(s,body.referenceAssistantId);if(r.referenceToken!==body.referenceToken)throw new DomainError('WRITE_CONFLICT','当前助手或项目目录已变化，请重新读取',409,true);return r;}
 function writable(r:ReturnType<typeof state>){if(r.reference.scope==='builtin')throw new DomainError('PRESET_READ_ONLY','默认助手只读，请新建或选择其他助手进行编辑',403,true);}
 function saveBase(_s:PromptScope,r:ReturnType<typeof state>,body:Record<string,unknown>):Agent{
  writable(r);
  if(!Object.hasOwn(body,'scopeDefaultToken'))throw new DomainError('PRECONDITION_REQUIRED','缺少范围助手凭据',428,true);
  if(r.scopeDefaultToken!==body.scopeDefaultToken)throw new DomainError('WRITE_CONFLICT','范围专用助手已变化',409,true);
  return r.reference;
 }
 function merge(s:PromptScope,base:Agent,raw:unknown):Agent{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new DomainError('INVALID_INPUT','修改内容无效',400,true);const changes=raw as Record<string,unknown>;exactFields(changes,['workspaceContent','projects']);const next=structuredClone(base);const resource=d.agents.scope(source(s));
  if(changes.workspaceContent!==undefined){if(s.kind!=='workspace')throw new DomainError('INVALID_INPUT','独立项目不能保存工作区内容',400,true);next.workspaceContent=contentNodes(changes.workspaceContent,65536);}
  if(changes.projects!==undefined){if(!Array.isArray(changes.projects))throw new DomainError('INVALID_INPUT','项目内容无效',400,true);const ids=new Set<string>();for(const row of changes.projects){if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!['projectId','content'].includes(k))||typeof row.projectId!=='string'||ids.has(row.projectId)||!resource.projects.some(p=>p.id===row.projectId)||base.source?.kind==='workspace'&&base.source.projectIds!==null&&!base.source.projectIds.includes(row.projectId))throw new DomainError('INVALID_INPUT','项目内容重复或超出助手范围',400,true);ids.add(row.projectId);const content=contentNodes(row.content);next.projectContents=next.projectContents.filter(p=>p.projectId!==row.projectId);if(content.length||base.source?.kind==='workspace'&&base.source.projectIds!==null)next.projectContents.push({projectId:row.projectId,content});}}
  validateSize(next);return next;
 }
 function prune(s:PromptScope){const terminal=[...tasks.values()].filter(t=>scopeKey(t.scope)===scopeKey(s)&&['succeeded','failed','cancelled'].includes(t.view.status)).sort((a,b)=>Date.parse(b.view.updatedAt)-Date.parse(a.view.updatedAt));for(const [index,task] of terminal.entries())if(index>=20||Date.now()-Date.parse(task.view.updatedAt)>86400000)tasks.delete(task.view.id);}
 function taskView(t:Task){let needsReload=true;try{needsReload=state(t.scope,t.view.referenceAssistantId).referenceToken!==t.token;}catch{/* Changed resources require a new read. */}return {...t.view,needsReload};}
 function task(s:PromptScope,id:string){assertAdminActor();d.agents.scope(source(s));prune(s);const value=tasks.get(id);if(!value||scopeKey(value.scope)!==scopeKey(s))throw new DomainError('NOT_FOUND','生成任务不存在或已失效',404,true);return value;}
 const service={
  get:settings,
  save(s:PromptScope,body:Record<string,unknown>){assertAdminActor();exactFields(body,['referenceAssistantId','referenceToken','scopeDefaultToken','changes']);if(!Object.hasOwn(body,'scopeDefaultToken'))throw new DomainError('PRECONDITION_REQUIRED','缺少范围助手凭据',428,true);const result=d.agents.atomic(()=>{const r=checked(s,body),base=saveBase(s,r,body);
   const next=merge(s,base,body.changes);
   if(base.id&&JSON.stringify(next)===JSON.stringify(base))return settings(s,base.id);
   const saved=d.agents.update(base.id,next,currentETag(base))!;return settings(s,saved.id);
  });d.changed?.(s,'settings');return result;},
  async preview(s:PromptScope,body:Record<string,unknown>){exactFields(body,['referenceAssistantId','referenceToken','scopeDefaultToken','draftChanges','primaryProjectId']);const r=checked(s,body),assistant=body.draftChanges===undefined?r.reference:(writable(r),merge(s,r.reference,body.draftChanges));const effectiveProjects=r.resource.projects.filter(p=>assistant.source?.kind!=='workspace'||assistant.source.projectIds===null||assistant.source.projectIds.includes(p.id));if(!effectiveProjects.length)throw new DomainError('SCOPE_MISMATCH','当前助手没有可用于预览的项目',409,true);const primary=body.primaryProjectId===undefined?effectiveProjects[0].id:body.primaryProjectId;if(typeof primary!=='string'||!r.resource.projects.some(p=>p.id===primary))throw new DomainError('INVALID_INPUT','主项目不属于当前范围',400,true);const xml=applicationPrompt(currentConfiguration(assistant),r.resource.projects,primary,s.kind==='workspace'?r.resource.name:undefined);return {systemPrompt:await d.preview(currentConfiguration(assistant),r.resource.projects.find(p=>p.id===primary)!.rootPath,xml),cwdProjectId:primary,isDefaultPrimary:body.primaryProjectId===undefined,defaultToolsPreview:true,isDraft:body.draftChanges!==undefined};},
  start(s:PromptScope,body:Record<string,unknown>,key:string){assertAdminActor();d.agents.scope(source(s));exactFields(body,['referenceAssistantId','referenceToken','target','requirements','currentDraft']);if(!key||key.length>256)throw new DomainError('INVALID_INPUT','缺少有效幂等键',400,true);prune(s);const digest=currentETag(body);for(const old of tasks.values())if(scopeKey(old.scope)===scopeKey(s)&&old.key===key){if(old.digest!==digest)throw new DomainError('IDEMPOTENCY_CONFLICT','幂等键已用于其他生成要求',409,true);return taskView(old);}const r=checked(s,body);writable(r);if(typeof body.requirements!=='string'||!body.requirements.trim()||Buffer.byteLength(body.requirements)>16384)throw new DomainError('INVALID_INPUT','请输入不超过16KiB的生成要求',400,true);
   const target=body.target as PromptTarget;if(!target||typeof target!=='object'||Array.isArray(target)||Object.keys(target).some(k=>!['kind','projectId'].includes(k))||!['project','architecture'].includes(target.kind)||target.kind==='architecture'&&(s.kind!=='workspace'||Object.hasOwn(target,'projectId'))||target.kind==='project'&&(typeof target.projectId!=='string'||!r.resource.projects.some(p=>p.id===target.projectId)))throw new DomainError('INVALID_INPUT','生成目标无效',400,true);
   const selected=r.reference.source?.kind==='workspace'?r.reference.source.projectIds:null;
   const projects=r.resource.projects.filter(p=>(selected===null||selected.includes(p.id))&&(target.kind==='architecture'||p.id===target.projectId));if(!projects.length)throw new DomainError('SCOPE_MISMATCH','目标超出当前助手范围',409,true);
   const currentDraft=body.currentDraft===undefined?[]:contentNodes(body.currentDraft,target.kind==='architecture'?65536:32768);if([...tasks.values()].some(t=>scopeKey(t.scope)===scopeKey(s)&&['queued','running','cancelling'].includes(t.view.status)))throw new DomainError('GENERATION_BUSY','本范围已有生成任务',409,true);
   const date=new Date().toISOString(),t:Task={scope:s,token:r.referenceToken,key,digest,controller:new AbortController(),view:{id:randomUUID(),referenceAssistantId:r.reference.id,target,status:'queued',createdAt:date,updatedAt:date,progress:'等待生成',result:null,error:null,needsReload:false}};tasks.set(t.view.id,t);
   const update=(values:Partial<GenerationView>)=>{Object.assign(t.view,values,{updatedAt:new Date().toISOString()});d.changed?.(s,'generations');};
   void Promise.resolve().then(async()=>{if(t.controller.signal.aborted){update({status:'cancelled',progress:'已取消'});return;}update({status:'running',progress:'正在整理文字'});try{const raw=await d.generate({projects:projects.map(({id,name})=>({id,name})),target,requirements:body.requirements as string,currentDraft},t.controller.signal,progress=>update({progress}));if(t.controller.signal.aborted){update({status:'cancelled',progress:'已取消'});return;}const result=contentNodes(raw,target.kind==='architecture'?65536:32768);if(target.kind==='architecture'&&result.length&&(result.length!==1||result[0].tag!=='architecture'))throw new DomainError('GENERATION_FAILED','模型返回了错误的系统地图结构',502,true);update({status:'succeeded',progress:'草稿已生成，尚未保存',result});}catch{update(t.controller.signal.aborted?{status:'cancelled',progress:'已取消'}:{status:'failed',progress:'生成失败',error:{code:'GENERATION_FAILED',message:'未能生成有效内容，原配置未修改'}});}finally{prune(s);}});d.changed?.(s,'generations');return taskView(t);
  },
  list(s:PromptScope){assertAdminActor();d.agents.scope(source(s));prune(s);return [...tasks.values()].filter(t=>scopeKey(t.scope)===scopeKey(s)).sort((a,b)=>b.view.createdAt.localeCompare(a.view.createdAt)).map(taskView);},
  generation(s:PromptScope,id:string){return taskView(task(s,id));},
  cancel(s:PromptScope,id:string){const t=task(s,id);if(['queued','running'].includes(t.view.status)){t.view.status='cancelling';t.view.updatedAt=new Date().toISOString();t.controller.abort();d.changed?.(s,'generations');}return taskView(t);}
 };return service;
}
export type PromptSettingsView=ReturnType<ReturnType<typeof createPromptSettingsService>['get']>;
