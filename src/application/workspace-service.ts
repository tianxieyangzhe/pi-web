import { createSessionOrganization } from './session-organization-service';
import {applicationChanges} from './application-changes';
import {switchSessionAssistant} from './session-assistant-service';
import {workspaceAssistantContext} from './assistant-context';
import {sessionFileChanges} from './session-file-changes';
import { createSessionRunMetrics, sessionTokenUsage, latestRunTokenUsage } from './session-run-metrics';
import { DomainError } from "@/domain/errors";
import { changeSessionContextFiles } from "./session-context-files-service";
import type { SessionContextFilesStore } from "./ports/session-context-files";
import { assertSessionAvailable, isSessionDeleting, runSessionDeletion } from './session-lock';
import type { SessionToolsRuntimePort } from './ports/session-tools';
import { sessionThinkingLevels, type SessionThinkingLevel, type SessionModelView } from '@/domain/session-tools';
import { digest, exactKeys, parseWorkspaceConfiguration, workspaceETag, workspacePrompt, type WorkspaceSession, type WorkspaceSessionDTO } from "@/domain/workspace";
import type { WorkspaceDirectories, WorkspaceRepository } from "./ports/workspace";
import type { PiRuntimePort, SessionRuntimeInput } from "./ports/pi-runtime";
import type { PiContextPort } from "./ports/pi-context";
import type { JsonObject, SessionState } from "@/domain/models";
import { assertAdminActor, assertVisibleWorkspace, currentIdentity, guestFixedTools } from './user-actor';
import { userDirectoryFor, userFileContext } from './user-files-service';
import { userActivities } from '@/infrastructure/auth/user-activities.server';
import { guestRuntimeCatalog } from '@/bootstrap/tool-configuration.server';
import { SessionPresence } from "./session-presence";
import { SessionEvents } from "./session-events";
import { parseMessageReferences, type ReferenceContent, type ProjectReferenceTarget } from "@/domain/message-references";

type Runtime = PiRuntimePort & PiContextPort & Partial<Pick<SessionToolsRuntimePort,'models'|'switchModel'>>;
type RequestIdentity={key:string;hash:string};
import { parseToolOptions, toolOptionsForDigest, type PrepareToolRun } from './tool-catalog-service';

export function createWorkspaceService(d: { archives?:import('./ports/session-archive').SessionArchiveStore; prepareTools?: PrepareToolRun; findProject?:(id:string)=>import('@/domain/models').Project|null; assistants?:import("./ports/session-assistant").SessionAssistantAccess; contextFiles?:SessionContextFilesStore; readContextFile?:(workspaceId:string,reference:{projectId:string;path:string})=>{name:string;bytes:Buffer}; assertWritable?:()=>void; repository: WorkspaceRepository; directories: WorkspaceDirectories; runtime: Runtime; sessionFiles?:ReturnType<typeof import('./session-file-service').createSessionFileService>; openHistory?:import('./ports/session-open-history').SessionOpenHistory; preview?:(value:WorkspaceSession)=>import('@/domain/session-preview').SessionPreview; projectChanges?: (workspaceId:string,projectId:string)=>Promise<{isGitRepository:boolean;status:string;workingPatch:string;stagedPatch:string;truncated:boolean}>; listFiles?: (workspaceId:string,projectId:string,path:string)=>Promise<unknown>; readFile?: (workspaceId:string,projectId:string,path:string,link:boolean)=>Promise<import('@/domain/file-preview').FilePreview | import('@/domain/file-preview').FileLinkTarget>; openFile?: (workspaceId:string,projectId:string,path:string)=>Promise<{opened:true}>; downloadFile?: (workspaceId:string,projectId:string,path:string)=>Promise<import('@/domain/file-preview').FileDownload>; resolveReference?: (workspaceId:string,reference:{projectId:string;path:string})=>ProjectReferenceTarget }) {
  const r=d.repository, rt=d.runtime;
  const organization=createSessionOrganization('workspace',d.archives,{assertWritable:assertImageUnlocked,list:ownerId=>{assertVisibleWorkspace(ownerId);return r.sessions(ownerId);},reorder:r.reorderCreatedAt?(...args)=>r.reorderCreatedAt!(...args):undefined});
  const running = new Map<string,{kind:'message'|'compact'|'model'|'context';done:Promise<void>;request?:RequestIdentity}>();
  const states = new Map<string,SessionState>();
  const stopping = new Set<string>();
  const steering = new Map<string,Promise<{accepted:boolean;sessionId:string;delivery:'steer'}>>();
  const opened = new Map<string,Promise<object>>();
  const observed = new Map<string,{handle:object;unsubscribe:()=>void}>();
  const configuring = new Set<string>();
  const ending = new Set<string>();
  const closing = new Map<string,Promise<unknown>>();
  const compactState = new Map<string,'idle'|'running'|'failed'|'cancelled'>();
  function scope(workspaceId:string,id:string,allowDeleting=false) { assertVisibleWorkspace(workspaceId); const value=r.session(workspaceId,id); if(!value)throw new DomainError('NOT_FOUND','工作区会话不存在',404,true);if(!allowDeleting)assertSessionAvailable(id);return value; }
  function state(value:WorkspaceSession):SessionState { return running.has(value.id)?running.get(value.id)!.kind==='message'?'running':'idle':states.get(value.id)??(value.nativeRef?'idle':'not_started'); }
  function input(value:WorkspaceSession,requireActive=false):SessionRuntimeInput {
    const workspace=r.get(value.workspaceId);if(!workspace)throw new DomainError('NOT_FOUND','工作区不存在',404,true);
    const project=workspace.projects.find(p=>p.id===value.defaultProjectId);if(!project)throw new DomainError('START_PROJECT_UNAVAILABLE','默认项目不可用',409,true);
    // Runtime adapter only: no independent Project or Session is created by this projection.
    const session:SessionRuntimeInput['session']={id:value.id,projectId:value.defaultProjectId,purpose:value.purpose,state:state(value),nativeRef:value.nativeRef,status:value.endedAt?'closed':'open',endedAt:value.endedAt,createdAt:value.createdAt,updatedAt:value.createdAt,lastActivityAt:null,agentId:null,assistantConfiguration:null,mcpIds:[],mcpSnapshots:[],nativeMetadata:{}};
    const assistant=d.assistants?.resolve({scope:'workspace',ownerId:value.workspaceId,sessionId:value.id},requireActive)??null;
    session.assistantConfiguration=assistant;session.agentId=assistant?.agentId??null;
    const configured=workspaceAssistantContext(assistant,workspace,project.id,d.findProject??(()=>null));
    if(value.nativeRef && value.nativeRef.cwd!==project.rootPath)throw new DomainError('NO_NATIVE_REF','默认目录与原生身份不一致',409,true);
    const identity = currentIdentity();
    const callerContext = identity && identity.user.name !== 'admin' ? userFileContext(identity.user.name)+"\n工作区成员项目的同级普通项目目录可作为依赖只读检索；这些目录不是工作区成员，不得修改。父目录自身及其文件不在授权范围，敏感文件仍拒绝。" : undefined;
    return {session,workingDirectory:project.rootPath,allowProjectRead:true,allowProjectWrite:!callerContext,nativeCodingTools:!callerContext,callerContext,assistantContext:configured,workspace:{id:workspace.id,defaultProjectId:project.id,projects:configured?.projects??workspace.projects,prompt:configured?.prompt??workspacePrompt(workspace,project.id)}};
  }
  const requests=new Map<string,{hash:string;promise:Promise<unknown>;error?:unknown}>();
  const runBoundaries=new Map<string,{runId:string;before:string[];after?:string[];complete:boolean}>();
  const entryIds=(entries:Array<{entry:unknown}>)=>entries.flatMap(({entry})=>{const id=(entry as {id?:unknown}|null)?.id;return typeof id==='string'?[id]:[];});
  const requestToken=(id:string,operation:string,key:string)=>JSON.stringify([id,operation,key]);
  function priorRequest<T>(token:string,hash:string):Promise<T>|undefined {
    const prior=requests.get(token);if(!prior)return;
    if(prior.hash!==hash)throw new DomainError('IDEMPOTENCY_CONFLICT','请求键已用于其他内容',409,true);
    if(prior.error)throw prior.error;
    return prior.promise as Promise<T>;
  }
  function dto(value:WorkspaceSession):WorkspaceSessionDTO { const {nativeRef:_,endedAt:__,...base}=value;const status=presence.has(value.id)?'open' as const:'closed' as const;return {...base,...organization.view(value.workspaceId,value),lastOpenedAt:d.openHistory?.get({scope:'workspace',ownerId:value.workspaceId,sessionId:value.id})??null,...(d.preview?.(value)??{lastUserInput:null,lastActivityAt:value.createdAt,previewUnavailable:false}),status,allowedActions:isSessionDeleting(value.id)?[]:imageLocked(value.id)?['read','inspect']:running.has(value.id)?running.get(value.id)?.kind==='message'?['read','steer','interrupt']:['read','inspect']:states.get(value.id)==='unavailable'?['read','inspect']:['read','send','end','inspect']}; }
  function forgetDeleted(id:string) {
    presence.forget(id);events.closeSession(id,'deleted');
    states.delete(id);compactState.delete(id);runBoundaries.delete(id);
    for(const key of requests.keys())if(JSON.parse(key)[0]===id)requests.delete(key);
  }
  async function release(id:string) { const observer=observed.get(id);observer?.unsubscribe();observed.delete(id);const handle=rt.getHandle(id);if(handle)await rt.close(handle); }
  const presence=new SessionPresence({busy:id=>isSessionDeleting(id)||running.has(id)||opened.has(id),release});
  function imageLocked(id: string) {
    const handle = rt.getHandle(id);
    return !!(handle && rt.imageActivity?.(handle));
  }
  function assertImageUnlocked(id: string) {
    if (imageLocked(id)) throw new DomainError('SESSION_BUSY', '正在处理图片，当前会话已锁定', 409, true);
  }
  const events=new SessionEvents(presence,undefined,id=>{
    const handle = rt.getHandle(id);
    return { running: running.get(id)?.kind === 'message', compacting: running.get(id)?.kind === 'compact' || !!(handle && rt.isCompacting?.(handle)),
      ...(states.get(id) === 'unavailable' ? { status: 'unavailable' } : handle ? { status: 'ready' } : {}),
      image: handle ? rt.imageActivity?.(handle) ?? null : null,
      steering: handle ? rt.steeringQueue?.(handle) ?? [] : [] };
  });
  function observe(id: string, handle: object) {
    if (observed.get(id)?.handle === handle) return;
    observed.get(id)?.unsubscribe();
    observed.set(id, { handle, unsubscribe: rt.subscribe?.(handle, event => events.agent(id, event)) ?? (() => {}) });
  }
  async function handleFor(value:WorkspaceSession,requireActive=false) {
    assertSessionAvailable(value.id);
    if(ending.has(value.id))throw new DomainError('SESSION_BUSY','会话正在结束',409,true);
    if(configuring.has(value.workspaceId))throw new DomainError('WORKSPACE_BUSY','工作区配置正在更新',409,true);
    let opening=opened.get(value.id);
    if(!opening){
      opening=(async()=>{
        const setup=input(value,requireActive);
        for(const project of setup.workspace!.projects)await d.directories.normalize(project.rootPath);
        let handle=rt.getHandle(value.id,setup);
        if(handle&&!running.has(value.id)&&!rt.isBusy?.(handle))await rt.refreshModel?.(handle);
        if(!handle){if(value.nativeRef)handle=await rt.restore(setup);else {if(!rt.initializeProject)throw new DomainError('RUNTIME_ERROR','原生初始化不可用',503,true);handle=await rt.initializeProject(setup,ref=>r.bindNative(value.workspaceId,value.id,ref));}}
        observe(value.id, handle);
        return handle;
      })().finally(()=>opened.delete(value.id));opened.set(value.id,opening);
    }
    return opening;
  }
  return {
    events,
    organize(workspaceId:string,id:string,body:Record<string,unknown>,etag:string){scope(workspaceId,id);d.assertWritable?.();return organization.change(workspaceId,id,body,etag);},
    assistant(workspaceId:string,id:string){scope(workspaceId,id);if(!d.assistants)throw new DomainError('SERVICE_RESTART_REQUIRED','助手服务需要重新加载',503,true);return d.assistants.read({scope:'workspace',ownerId:workspaceId,sessionId:id});},
    async changeAssistant(workspaceId:string,id:string,body:Record<string,unknown>,etag:string,lease:string){
      const value=scope(workspaceId,id);presence.assertLease(id,lease);d.assertWritable?.();
      if(running.has(id)||opened.has(id)||ending.has(id)||closing.has(id)||configuring.has(workspaceId))throw new DomainError('SESSION_BUSY','会话正在运行或切换',409,true);
      if(!d.assistants)throw new DomainError('SERVICE_RESTART_REQUIRED','助手服务需要重新加载',503,true);
      let finish!:()=>void;const done=new Promise<void>(resolve=>{finish=resolve;});running.set(id,{kind:'context',done});
      try {
        scope(workspaceId,id);presence.assertLease(id,lease);
        const result=switchSessionAssistant(d.assistants,rt,{scope:'workspace',ownerId:workspaceId,sessionId:id},body,etag,()=>input(value,true));
        events.agent(id,{type:'context_changed'});
        return result;
      } finally { running.delete(id);finish(); }
    },
    contextFiles(workspaceId:string,id:string) {
      scope(workspaceId,id);
      if(!d.contextFiles)throw new DomainError('SERVICE_RESTART_REQUIRED','参考文件服务需要重新加载',503,true);
      return d.contextFiles.read(id);
    },
    async changeContextFiles(workspaceId:string,id:string,method:'POST'|'DELETE',body:Record<string,unknown>,etag:string,lease:string) {
      const value=scope(workspaceId,id);presence.assertLease(id,lease);d.assertWritable?.();
      if(running.has(id)||opened.has(id)||ending.has(id)||closing.has(id)||configuring.has(workspaceId))throw new DomainError('SESSION_BUSY','会话正在运行或切换',409,true);
      if(!d.contextFiles||!d.readContextFile)throw new DomainError('SERVICE_RESTART_REQUIRED','参考文件服务需要重新加载',503,true);
      let finish!:()=>void;const done=new Promise<void>(resolve=>{finish=resolve;});running.set(id,{kind:'context',done});
      try{
        scope(workspaceId,id);
        const result=changeSessionContextFiles(d.contextFiles,id,method,body,etag,reference=>d.readContextFile!(workspaceId,reference));
        applicationChanges.publish({topic:"context-files",key:id});events.agent(id,{type:"context_changed"});return result;
      }finally{running.delete(id);finish();presence.settled(id);}
    },
    async sessionFileOpen(workspaceId:string,sessionId:string,path:string){
      scope(workspaceId,sessionId);
      if(!d.sessionFiles)throw new DomainError('SERVICE_RESTART_REQUIRED','请重新加载文件服务',503,true);
      return d.sessionFiles.open(workspaceId,sessionId,path);
    },
    async sessionFilePreview(workspaceId:string,sessionId:string,path:string) {
      scope(workspaceId,sessionId);
      if(!d.sessionFiles)throw new DomainError('FILE_PREVIEW_UNAVAILABLE','会话文件服务尚未加载，请重启服务',503,true);
      return d.sessionFiles.preview(workspaceId,sessionId,path);
    },
    async sessionFileDownload(workspaceId:string,sessionId:string,path:string) {
      scope(workspaceId,sessionId);
      if(!d.sessionFiles)throw new DomainError('FILE_DOWNLOAD_UNAVAILABLE','会话文件服务尚未加载，请重启服务',503,true);
      return d.sessionFiles.download(workspaceId,sessionId,path);
    },
    list:()=>{const identity=currentIdentity();return r.list().filter(value=>!identity||identity.user.name==='admin'||identity.user.workspaceIds.includes(value.id));},
    get:(id:string)=>{assertVisibleWorkspace(id);const value=r.get(id);if(!value)throw new DomainError('NOT_FOUND','工作区不存在',404,true);return value;},
    directories:(path?:string)=>d.directories.list(path),
    async createDirectory(body:Record<string,unknown>){
      assertAdminActor();
      exactKeys(body,['parent','name']);
      const {parent,name}=body;
      if(typeof parent!=='string'||!parent)throw new DomainError('INVALID_INPUT','请选择父目录',400,true);
      if(typeof name!=='string'||!name.trim()||['.','..'].includes(name.trim())||/[\\/\x00-\x1f\x7f]/.test(name))
        throw new DomainError('INVALID_INPUT','请输入单个有效目录名，不能包含路径分隔符',400,true);
      return d.directories.create(parent,name.trim());
    },
    async projectChanges(workspaceId:string,projectId:string) {
      const workspace=r.get(workspaceId);
      if(!workspace?.projects.some(p=>p.id===projectId))throw new DomainError('NOT_FOUND','工作区项目不存在',404,true);
      if(!d.projectChanges)throw new DomainError('SERVICE_RESTART_REQUIRED','项目 Git 服务尚未加载，请重新加载应用服务',503,true);
      return d.projectChanges(workspaceId,projectId);
    },
    async files(workspaceId:string,projectId:string,path:string) { const workspace=r.get(workspaceId);if(!workspace?.projects.some(p=>p.id===projectId))throw new DomainError('NOT_FOUND','工作区项目不存在',404,true);return d.listFiles?.(workspaceId,projectId,path); },
    async readFile(workspaceId:string,projectId:string,path:string|null,link=false) { const workspace=r.get(workspaceId);if(!workspace?.projects.some(p=>p.id===projectId))throw new DomainError('NOT_FOUND','工作区项目不存在',404,true);if(!d.readFile)throw new DomainError('FILE_PREVIEW_UNAVAILABLE','文件预览尚未加载，请重启服务',503,true);if(link&&path===null)throw new DomainError('INVALID_PATH','缺少目标相对路径',400,true);return d.readFile(workspaceId,projectId,path??'',link); },
    async openFile(workspaceId:string,projectId:string,path:string){
      if(!r.get(workspaceId)?.projects.some(p=>p.id===projectId))throw new DomainError('NOT_FOUND','工作区项目不存在',404,true);
      if(!path)throw new DomainError('INVALID_PATH','缺少文件相对路径',400,true);
      if(!d.openFile)throw new DomainError('SERVICE_RESTART_REQUIRED','请重新加载文件服务',503,true);
      return d.openFile(workspaceId,projectId,path);
    },
    async downloadFile(workspaceId:string,projectId:string,path:string) { const workspace=r.get(workspaceId);if(!workspace?.projects.some(p=>p.id===projectId))throw new DomainError('NOT_FOUND','工作区项目不存在',404,true);if(!path)throw new DomainError('INVALID_PATH','缺少文件相对路径',400,true);if(!d.downloadFile)throw new DomainError('FILE_DOWNLOAD_UNAVAILABLE','文件下载尚未加载，请重启服务',503,true);return d.downloadFile(workspaceId,projectId,path); },
    deleteWorkspace(id:string,expected:string) {
      assertAdminActor();
      if(!expected)throw new DomainError('PRECONDITION_REQUIRED','缺少 If-Match',428,true);
      if(configuring.has(id))throw new DomainError('WORKSPACE_BUSY','工作区配置正在更新',409,true);
      let sessions:string[]=[];
      r.delete(id,expected,ids=>{
        sessions=ids;
        for(const sid of ids){
          assertSessionAvailable(sid);
          const handle=rt.getHandle(sid);
          if(running.has(sid)||opened.has(sid)||ending.has(sid)||closing.has(sid)||stopping.has(sid)||imageLocked(sid)||
            (handle&&(rt.isBusy?.(handle)||rt.isCompacting?.(handle))))
            throw new DomainError('SESSION_BUSY','工作区有正在执行的操作，请结束后再删除',409,true);
        }
      });
      applicationChanges.removed('workspaces',id);
      for(const sid of sessions){
        forgetDeleted(sid);
        void release(sid).catch(error=>console.error('释放已删除工作区的会话失败',error));
      }
      return {deleted:true};
    },
    async save(id:string|null,body:Record<string,unknown>,credential:string) {
      assertAdminActor();
      const configuration=parseWorkspaceConfiguration(body);
      if(!credential)throw new DomainError('PRECONDITION_REQUIRED',id?'缺少 If-Match':'缺少 Idempotency-Key',428,true);
      if(id&&configuring.has(id))throw new DomainError('WORKSPACE_BUSY','工作区配置正在更新',409,true);
      if(id)configuring.add(id);
      try {
        if(id)for(const value of r.sessions(id)){if(running.has(value.id)||opened.has(value.id)||ending.has(value.id))throw new DomainError('WORKSPACE_BUSY','工作区有运行或压缩中的会话',409,true);}
        for(const project of configuration.projects)project.rootPath=await d.directories.normalize(project.rootPath);
        if(id)for(const value of r.sessions(id))assertSessionAvailable(value.id);
        return r.save(id,configuration,credential);
      }finally{if(id)configuring.delete(id);}
    },
    sessions:(workspaceId:string)=>r.sessions(workspaceId).map(dto),
    session:(workspaceId:string,id:string)=>dto(scope(workspaceId,id)),
    createSession(workspaceId:string,body:Record<string,unknown>,key:string) {
      exactKeys(body,['defaultProjectId','purpose','assistantId']);
      if(!key)throw new DomainError('PRECONDITION_REQUIRED','缺少 Idempotency-Key',428,true);
      if(configuring.has(workspaceId))throw new DomainError('WORKSPACE_BUSY','工作区配置正在更新',409,true);
      if(body.defaultProjectId!==undefined&&typeof body.defaultProjectId!=='string'||body.purpose!==undefined&&(typeof body.purpose!=='string'||body.purpose.length>500))throw new DomainError('INVALID_INPUT','会话创建参数无效',400,true);
      return dto(r.createSession(workspaceId,body.defaultProjectId as string|undefined,String(body.purpose??'工作区会话'),key,body.assistantId===undefined?'agent_default':typeof body.assistantId==='string'&&body.assistantId?body.assistantId:(()=>{throw new DomainError('INVALID_INPUT','助手身份无效',400,true);})()));
    },
    async open(workspaceId:string,id:string) {
      if(ending.has(id))throw new DomainError('SESSION_BUSY','会话正在结束或删除',409,true);
      const value=scope(workspaceId,id);if(configuring.has(workspaceId))throw new DomainError('WORKSPACE_BUSY','工作区配置正在更新',409,true);
      {
        if(running.get(id)?.kind==='model')throw new DomainError('SESSION_BUSY','会话正在切换模型',409,true);
        try{await handleFor(value);states.set(id,'idle');}
        catch(error){if(!value.nativeRef||!(error instanceof DomainError)||!['MODEL_NOT_FOUND','MODEL_UNAVAILABLE'].includes(error.code))throw error;await rt.readTree!(input(value));states.set(id,'unavailable');}
      }
      d.openHistory?.record({scope:'workspace',ownerId:workspaceId,sessionId:id});
      return {leaseId:presence.open(id),status:states.get(id)==='unavailable'?'unavailable':running.has(id)?'running':'ready',outcome:null};
    },
    async models(workspaceId:string,id:string,lease:string):Promise<SessionModelView>{
      const value=scope(workspaceId,id);if(!rt.models)throw new DomainError('RUNTIME_ERROR','模型列表能力不可用',503,true);
      const view=await rt.models(input(value));let reason:string|null=null;
      try{presence.assertLease(id,lease);if(!value.nativeRef)throw new DomainError('NO_NATIVE_REF','会话尚未初始化',409,true);if(running.has(id)||opened.has(id)||ending.has(id)||configuring.has(workspaceId))throw new DomainError('SESSION_BUSY','会话正在变化',409,true);}catch(error){reason=error instanceof DomainError?error.code:'RUNTIME_ERROR';}
      return {...view,canSwitch:reason===null,unavailableReason:reason};
    },
    async switchModel(workspaceId:string,id:string,body:Record<string,unknown>,key:string,lease:string):Promise<SessionModelView>{
      exactKeys(body,['provider','modelId','thinkingLevel']);
      if(body.thinkingLevel!==undefined&&!sessionThinkingLevels.includes(body.thinkingLevel as SessionThinkingLevel))throw new DomainError('INVALID_INPUT','思考等级无效',400,true);
      const value=scope(workspaceId,id);presence.assertLease(id,lease);
      if(!/^[\x21-\x7e]{1,128}$/.test(key))throw new DomainError('INVALID_IDEMPOTENCY_KEY','缺少或无效幂等键',400,true);
      for(const field of ['provider','modelId'])if(typeof body[field]!=='string'||!(body[field] as string).trim()||Array.from(body[field] as string).length>1024)throw new DomainError('INVALID_INPUT','模型标识无效',400,true);
      const token=requestToken(id,'model',key),hash=digest(body),prior=priorRequest<void>(token,hash);
      if(prior){await prior;return this.models(workspaceId,id,lease);}
      if(!value.nativeRef)throw new DomainError('NO_NATIVE_REF','会话尚未初始化',409,true);
      if(running.has(id)||opened.has(id)||ending.has(id)||configuring.has(workspaceId))throw new DomainError('SESSION_BUSY','会话正在变化',409,true);
      if(!rt.models||!rt.switchModel)throw new DomainError('RUNTIME_ERROR','模型切换能力不可用',503,true);
      let finish!:()=>void;const done=new Promise<void>(resolve=>{finish=resolve;});running.set(id,{kind:'model',done});
      const work=Promise.resolve().then(async()=>{await rt.switchModel!(input(scope(workspaceId,id)),{provider:body.provider as string,modelId:body.modelId as string,...(body.thinkingLevel!==undefined?{thinkingLevel:body.thinkingLevel as SessionThinkingLevel}:{})});const handle=rt.getHandle(id);if(handle)observe(id,handle);states.set(id,'idle');}).finally(()=>{running.delete(id);finish();presence.settled(id);});
      requests.set(token,{hash,promise:work});
      await work;
      events.agent(id,{type:'model_changed'});
      return this.models(workspaceId,id,lease);
    },
    assertLease:(id:string,lease:string)=>{assertSessionAvailable(id);presence.assertLease(id,lease);},
    close:(id:string,lease:string)=>presence.release(id,lease),
    async changes(workspaceId:string,id:string,selection?:{runId:string;fileId:string}) {
      const value=scope(workspaceId,id),tree=await this.messages(workspaceId,id),boundary=runBoundaries.get(id);
      return sessionFileChanges(tree.entries,boundary?{...boundary,running:running.get(id)?.kind==='message'}:null,selection,[input(value).workingDirectory,...r.get(workspaceId)!.projects.map(project=>project.rootPath)]);
    },
    async messages(workspaceId:string,id:string){
      const value=scope(workspaceId,id),tree=value.nativeRef?await rt.readTree!(input(value)):{entries:[],activeLeafId:null};
      const boundary=runBoundaries.get(id);if(boundary&&!boundary.complete)boundary.after=entryIds(tree.entries);
      return {...tree,tokenUsage:sessionTokenUsage(tree.entries),latestRunUsage:boundary?latestRunTokenUsage(tree.entries,boundary.before,boundary.after,boundary.complete):null};
    },
    async accept(workspaceId:string,id:string,body:Record<string,unknown>,key:string,lease:string) {
      exactKeys(body,['content','references','webSearch','toolSearch','toolOptions']);const fixed=guestFixedTools(body);const options=fixed??parseToolOptions(body.toolOptions);for(const field of ['webSearch','toolSearch'])if(body[field]!==undefined&&typeof body[field]!=='boolean')throw new DomainError('INVALID_INPUT',`${field}必须为布尔值`,400,true);const value=scope(workspaceId,id);presence.assertLease(id,lease);
      if(typeof body.content!=='string'||!body.content.trim()||Buffer.byteLength(body.content)>32768)throw new DomainError('INVALID_INPUT','消息不能为空且不得超过 32KiB',400,true);
      if(!key)throw new DomainError('PRECONDITION_REQUIRED','缺少 Idempotency-Key',428,true);
      const caller=currentIdentity();const guest=caller&&caller.user.name!=='admin'?{userId:caller.user.id,revision:caller.user.revision,name:caller.user.name}:undefined;
      const {webSearch,toolSearch,toolOptions:_,...originalBody}=body;
      const hash=digest({...originalBody,...(webSearch===true?{webSearch:true}:{}),...(fixed ? { guest } : toolSearch === true ? { toolSearch: true } : {}),...(fixed?{guestTools:options}:toolOptionsForDigest(options,toolSearch===true))});
      const token=requestToken(id,'message',key),prior=priorRequest<{accepted:boolean;sessionId:string}>(token,hash);if(prior)return prior;
      if(configuring.has(workspaceId)||running.has(id)||ending.has(id))throw new DomainError('SESSION_BUSY','会话正在运行或工作区正在更新',409,true);
      // Reserve before the first await; a second request cannot race preparation.
      let finish!:()=>void;const done=new Promise<void>(resolve=>{finish=resolve;});running.set(id,{kind:'message',done,request:{key,hash}});
      const content=body.content;
      const acceptance=Promise.resolve().then(async()=>{
      try {
        const workspace=r.get(workspaceId)!;
        const references=parseMessageReferences(body.references,new Set(workspace.projects.map(p=>p.id)),d.resolveReference?reference=>d.resolveReference!(workspaceId,reference):undefined,!guest);
        if (options && !d.prepareTools) throw new DomainError('TOOL_UNAVAILABLE','当前运行时未装配工具选择',409,true);
        const tools = options && await d.prepareTools!(options, fixed ? false : toolSearch === true, () => fixed ? { read: [...workspace.projects.map(project => project.rootPath), userDirectoryFor(guest!.name)], write: [userDirectoryFor(guest!.name)], siblingProjects: workspace.projects.map(project=>project.rootPath) } : workspace.projects.map(project => project.rootPath), fixed ? guestRuntimeCatalog() : undefined);
        const handle=await handleFor(value,true);
        const imageRefs = references.flatMap(item => item.type === 'session_image' ? [item.ref] : []);
        if (imageRefs.length) {
          if (!rt.validateImageReferences) throw new DomainError('REFERENCE_UNAVAILABLE', '会话原图暂不可用', 503, true);
          await rt.validateImageReferences(handle, imageRefs);
        }
        if(body.webSearch===true){if(!rt.validateWebSearch)throw new DomainError('WEB_SEARCH_UNSUPPORTED','当前运行时不支持服务端搜索，请关闭联网搜索',422,true);rt.validateWebSearch(handle);}
        if(!fixed&&body.toolSearch===true){if(!rt.validateToolSearch)throw new DomainError('TOOL_SEARCH_UNAVAILABLE','当前运行时未装配工具搜索，请关闭工具搜索或重启服务',422,true);rt.validateToolSearch();}
        if(guest)userActivities.track(guest.userId,{abort(){void rt.interrupt(handle);},done});
        const before=await rt.readTree?.(input(scope(workspaceId,id)));
        runBoundaries.set(id,{runId:key,before:entryIds(before?.entries??[]),complete:false});
        const metrics=createSessionRunMetrics();let metricsFailed=false;
        states.set(id,'running');events.agent(id,{type:'session_state',state:'starting'});events.agent(id,metrics.started());
        const work=rt.send(handle,content,event=>{if(metrics.observe(event))events.agent(id,{...metrics.finish(),type:'run_progress',complete:false});if(event.type!=='pi_event'&&event.type!=='entry_link')events.agent(id,event);},undefined,references,true,body.webSearch===true,body.toolSearch===true,tools)
          .then(async()=>{const boundary=runBoundaries.get(id);if(boundary){const tree=await rt.readTree?.(input(scope(workspaceId,id,true)));boundary.after=entryIds(tree?.entries??[]);boundary.complete=true;}states.set(id,'idle');events.agent(id,{type:'complete'});})
          .catch(error=>{metricsFailed=true;const request=requests.get(token);if(request)request.error=error;states.set(id,'idle');events.agent(id,{type:'error',code:error instanceof DomainError?error.code:'RUNTIME_ERROR',message:error instanceof DomainError?error.message:'Pi Runtime执行失败',recoverable:true});})
          .finally(()=>{running.delete(id);finish();presence.settled(id);events.agent(id,metrics.finish(metricsFailed));});
        running.set(id,{kind:'message',done:work,request:{key,hash}});
        return {accepted:true,sessionId:id};
      } finally {if(running.get(id)?.done===done){running.delete(id);finish();presence.settled(id);}}
      });
      requests.set(token,{hash,promise:acceptance});
      return acceptance;
    },
    steer(workspaceId:string,id:string,body:Record<string,unknown>,key:string,lease:string) {
      exactKeys(body,['content']);
      scope(workspaceId,id);presence.assertLease(id,lease);
      if(typeof body.content!=='string'||!body.content.trim())throw new DomainError('INVALID_INPUT','纠正内容不能为空',400,true);
      if(Buffer.byteLength(body.content)>32768)throw new DomainError('REQUEST_TOO_LARGE','纠正内容不得超过32KiB',413,true);
      if(!/^[\x21-\x7e]{1,128}$/.test(key))throw new DomainError('INVALID_IDEMPOTENCY_KEY','缺少有效的Idempotency-Key',400,true);
      const handle=rt.getHandle(id),hash=digest(body),identity=JSON.stringify([id,key]);
      if(!handle)throw new DomainError('SESSION_NOT_RUNNING','当前没有可纠正的运行请求',409,true);
      const token=requestToken(id,'steer',key),prior=priorRequest<{accepted:boolean;sessionId:string;delivery:'steer'}>(token,hash);
      if(prior)return prior;
      const result=()=>({accepted:true,sessionId:id,delivery:'steer' as const});
      if(configuring.has(workspaceId)||ending.has(id)||running.get(id)?.kind==='compact'||running.get(id)?.kind==='model'||running.get(id)?.kind==='context')throw new DomainError('SESSION_BUSY','当前不能纠正',409,true);
      const current=running.get(id);
      if(current?.kind!=='message'||!current.request||stopping.has(id)||!rt.steer)throw new DomainError('SESSION_NOT_RUNNING','当前没有可纠正的运行请求',409,true);
      const work=Promise.resolve().then(async()=>{
        scope(workspaceId,id);presence.assertLease(id,lease);
        if(stopping.has(id)||running.get(id)!==current)throw new DomainError('SESSION_NOT_RUNNING','运行已经结束',409,true);
        await rt.steer!(handle,body.content as string);
        return result();
      }).finally(()=>steering.delete(identity));
      requests.set(token,{hash,promise:work});
      steering.set(identity,work);return work;
    },
    async interrupt(workspaceId:string,id:string){scope(workspaceId,id);assertImageUnlocked(id);if(running.has(id)&&running.get(id)?.kind!=='message')throw new DomainError('SESSION_BUSY','当前不是可中止的主请求',409,true);const handle=rt.getHandle(id);stopping.add(id);try{if(handle&&running.has(id)){await rt.interrupt(handle);await running.get(id)?.done;}return dto(scope(workspaceId,id));}finally{stopping.delete(id);}},
    async restore(workspaceId:string,id:string){const value=scope(workspaceId,id);if(running.has(id))throw new DomainError('SESSION_BUSY','会话正在运行',409,true);await handleFor(value);states.set(id,'idle');return dto(value);},
    async end(workspaceId:string,id:string) {
      const value=scope(workspaceId,id);
      if(running.has(id)||opened.has(id)||ending.has(id)||configuring.has(workspaceId))throw new DomainError('SESSION_BUSY','请先停止运行或压缩',409,true);
      ending.add(id);
      const work=(async()=>{try {events.closeSession(id);presence.forget(id);await release(id);return dto(value);}
        finally {ending.delete(id);closing.delete(id);}})();
      closing.set(id,work);return work;
    },
    async deleteSession(workspaceId:string,id:string) {
      scope(workspaceId,id,true);
      assertImageUnlocked(id);
      return runSessionDeletion(id,async()=>{
        await Promise.allSettled([opened.get(id),closing.get(id)]);
        const handle=rt.getHandle(id),operation=running.get(id);
        if(handle){
          if(rt.stopForDeletion)await rt.stopForDeletion(handle);
          else {
            if(operation?.kind==='compact')rt.cancelCompaction(handle);
            if(operation?.kind==='message'||rt.isBusy?.(handle))await rt.interrupt(handle);
          }
        }
        if(operation)await operation.done;
        await Promise.allSettled([...steering].filter(([key])=>JSON.parse(key)[0]===id).map(([,work])=>work));
        await release(id);
        r.deleteSession(workspaceId,id);
        applicationChanges.removed('workspaces',workspaceId,id);
        forgetDeleted(id);
        return {deleted:true,sessionId:id};
      });
    },
    contextContent(workspaceId:string,id:string){
      scope(workspaceId,id);
      if(!rt.readContextContent)throw new DomainError('SERVICE_RESTART_REQUIRED','请重新加载服务以查看当前上下文',503,true);
      return rt.readContextContent(id);
    },
    async inspect(workspaceId:string,id:string){const value=scope(workspaceId,id),inspection=await rt.inspect(input(value));inspection.compactionState=compactState.get(id)??'idle';inspection.canCancelCompaction=running.get(id)?.kind==='compact';if(running.has(id)||opened.has(id)||ending.has(id)||configuring.has(workspaceId)){inspection.canCompact=false;inspection.canClear=false;inspection.unavailableReason='会话正在运行';inspection.clearUnavailableReason=inspection.unavailableReason;}return inspection;},
    async compact(workspaceId:string,id:string){const value=scope(workspaceId,id);if(running.has(id)||ending.has(id)||configuring.has(workspaceId))throw new DomainError('SESSION_BUSY','当前不能压缩',409,true);assertSessionAvailable(id);if(running.has(id)||ending.has(id)||configuring.has(workspaceId))throw new DomainError('SESSION_BUSY','会话或工作区正在变化',409,true);const handle=rt.getHandle(id);if(!handle)throw new DomainError('RUNTIME_NOT_OPEN','会话连接不可用，请重新连接',409,true);compactState.set(id,'running');const done=rt.compact(handle).then(()=>{if(compactState.get(id)!=='cancelled')compactState.set(id,'idle');}).catch(()=>{if(compactState.get(id)!=='cancelled')compactState.set(id,'failed');}).finally(()=>{running.delete(id);presence.settled(id);events.agent(id,{type:"context_changed"});});running.set(id,{kind:'compact',done});return {accepted:true};},
    async clearContext(workspaceId:string,id:string,key:string,lease:string){
      const value=scope(workspaceId,id);presence.assertLease(id,lease);d.assertWritable?.();
      if(!/^[\x21-\x7e]{1,128}$/.test(key))throw new DomainError('INVALID_IDEMPOTENCY_KEY','缺少或无效幂等键',400,true);
      const token=requestToken(id,'clear',key),hash=digest({operation:'clear-context'}),prior=priorRequest<void>(token,hash);
      if(prior){await prior;return {inspection:await this.inspect(workspaceId,id)};}
      if(running.has(id)||opened.has(id)||ending.has(id)||configuring.has(workspaceId))throw new DomainError('SESSION_BUSY','会话正在变化',409,true);
      const handle=rt.getHandle(id);if(!handle)throw new DomainError('RUNTIME_NOT_OPEN','请先打开会话',409,true);
      if(!rt.clearContext)throw new DomainError('SERVICE_RESTART_REQUIRED','清空能力不可用，请重启应用服务',503,true);
      let finish!:()=>void;const done=new Promise<void>(resolve=>{finish=resolve;});running.set(id,{kind:'context',done});
      const work=Promise.resolve().then(async()=>{scope(workspaceId,id);presence.assertLease(id,lease);const inspection=await rt.inspect(input(value));if(!inspection.canClear)throw new DomainError('NOTHING_TO_CLEAR',inspection.clearUnavailableReason??'没有可清空的上下文',409,true);await rt.clearContext!(handle);}).finally(()=>{running.delete(id);finish();presence.settled(id);events.agent(id,{type:'context_changed'});});
      requests.set(token,{hash,promise:work});await work;return {inspection:await this.inspect(workspaceId,id)};
    },
    cancelCompact(workspaceId:string,id:string){scope(workspaceId,id);const handle=rt.getHandle(id);if(!handle||running.get(id)?.kind!=='compact')throw new DomainError('COMPACTION_NOT_RUNNING','没有运行中的压缩',409,true);rt.cancelCompaction(handle);compactState.set(id,'cancelled');return {accepted:true};},

  };
}
