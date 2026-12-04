import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DomainError } from '@/domain/errors';
import {requireRole} from '@/domain/agent-definition';
import type {SessionCatalogPort} from './ports/core';
import type { Session } from '@/domain/models';
import { sessionThinkingLevels, type SessionThinkingLevel, type SessionModelView, type SessionOperation } from '@/domain/session-tools';
import type { SessionRepositoryPort } from './ports/core';
import type { ProjectRepositoryPort } from './ports/catalog';
import type { PiRuntimePort, SessionRuntimeInput } from './ports/pi-runtime';
import type { SessionToolsRuntimePort } from './ports/session-tools';
import { canonical, hash } from '@/domain/project-operations';
import { createdSessionId, operationIdentity } from './session-operation-identity';
import { releaseSession, assertSessionAvailable, acquireSession, sessionLocks } from './session-lock';
import { exactFields } from './project-session-service';
import { bindIdentity, guestFixedTools, assertVisibleProject, currentIdentity } from './user-actor';
import { userDirectoryFor, userFileContext } from './user-files-service';
import { userActivities } from '@/infrastructure/auth/user-activities.server';
import { guestRuntimeCatalog } from '@/bootstrap/tool-configuration.server';
import { parseToolOptions, toolOptionsForDigest, type PrepareToolRun, type ToolRun } from './tool-catalog-service';

type Execution = { steer?:(id:string,content:string)=>Promise<void>; assertLease:(id:string,lease:string|null)=>void; hasLease:(id:string)=>boolean; open:(id:string,key:string,readOnly?:boolean)=>Promise<unknown>; interrupt:(id:string)=>Promise<void>; restore:(id:string)=>Promise<Session>; deleteSession?:(projectId:string,id:string)=>Promise<unknown>; accept:(id:string,content:string,references?:unknown,onSettled?:(error?:unknown)=>void,webSearch?:boolean,toolSearch?:boolean,tools?:ToolRun)=>{accepted:boolean;sessionId:string}; };
export function createSessionToolsService(d: {
  sessions:SessionRepositoryPort; projects:ProjectRepositoryPort; runtime:PiRuntimePort & SessionToolsRuntimePort;
  execution:Execution; assertWritable:()=>void; prepareTools?: PrepareToolRun;
  present:(session:Session)=>unknown; catalog:SessionCatalogPort; externalRunning?:(operationId:string)=>boolean;
}) {
  const active = new Map<string,Promise<unknown>>();
  const preparingTools = new Set<string>();
  const isRunning=(id:string)=>active.has(id)||!!d.externalRunning?.(id);
  function scope(projectId:string,id:string,allowDeleting=false):SessionRuntimeInput {
    const session=d.sessions.get(id),project=d.projects.get(projectId);
    if(!session||!project||session.projectId!==projectId)throw new DomainError('NOT_FOUND','会话不存在',404,true);
    assertVisibleProject(projectId);
    if(!allowDeleting)assertSessionAvailable(id);
    const identity=currentIdentity();
    const callerContext = identity && identity.user.name !== 'admin' ? userFileContext(identity.user.name) : undefined;
    return {session,workingDirectory:project.rootPath,allowProjectRead:true,allowProjectWrite:!callerContext,nativeCodingTools:!callerContext,projectSession:true,callerContext};
  }
  const requests = new Map<string,{digest:string;promise:Promise<unknown>;error?:unknown}>();
  function editable(input:SessionRuntimeInput) {if(d.projects.get(input.session.projectId)?.status!=='active')throw new DomainError('PROJECT_UNAVAILABLE','项目当前不可用',409,true);}
  function run<T>(projectId:string,id:string,operation:SessionOperation,key:string,payload:unknown,work:(input:SessionRuntimeInput)=>Promise<T>,control=false):Promise<T> {
    const input=scope(projectId,id);d.assertWritable();
    const token=operationIdentity(projectId,id,operation,key),digest=hash(canonical(payload));
    const prior=requests.get(token);
    if(prior){if(prior.digest!==digest)throw new DomainError('IDEMPOTENCY_CONFLICT','请求键已用于不同内容',409,true);return prior.promise as Promise<T>;}
    if(!control)acquireSession(id);
    const promise=Promise.resolve().then(()=>work(input)).finally(()=>{if(!control)releaseSession(id);active.delete(token);});
    requests.set(token,{digest,promise});active.set(token,promise);
    return promise;
  }
  async function modelView(projectId:string,id:string,lease?:string|null):Promise<SessionModelView> {
    const input=scope(projectId,id),view=await d.runtime.models(input);
    let reason:string|null=null;
    try{d.assertWritable();editable(input);if(sessionLocks.has(id))throw new DomainError('SESSION_BUSY','会话正在运行',409,true);if(lease)d.execution.assertLease(id,lease);else if(!d.execution.hasLease(id))throw new DomainError('RUNTIME_NOT_OPEN','请先打开会话',409,true);}catch(error){reason=error instanceof DomainError?error.code:'RUNTIME_ERROR';}
    return {...view,canSwitch:reason===null,unavailableReason:reason};
  }
  return {
    running:isRunning,
    models:modelView,
    switchModel(projectId:string,id:string,body:Record<string,unknown>,key:string,lease:string|null) {
      exactFields(body,['provider','modelId','thinkingLevel']);
      if(body.thinkingLevel!==undefined&&!sessionThinkingLevels.includes(body.thinkingLevel as SessionThinkingLevel))throw new DomainError('INVALID_INPUT','思考等级无效',400,true);
      if(typeof body.provider!=='string'||!body.provider||body.provider.length>1024||typeof body.modelId!=='string'||!body.modelId||body.modelId.length>1024)throw new DomainError('INVALID_INPUT','请选择有效模型',400,true);
      const identity={provider:body.provider,modelId:body.modelId,...(body.thinkingLevel!==undefined?{thinkingLevel:body.thinkingLevel as SessionThinkingLevel}:{})};
      d.execution.assertLease(id,lease);
      return run(projectId,id,'switch-model',key,identity,async input=>{editable(input);await d.runtime.switchModel(input,identity);d.sessions.updateRuntime(id,{state:"idle"});}).then(()=>modelView(projectId,id,lease));
    },
    adoptAgent(projectId:string,id:string,body:Record<string,unknown>,key:string,etag:string|null) {
      exactFields(body,['agentId','revision','contentSha256']);
      if(typeof body.agentId!=='string'||!Number.isInteger(body.revision)||Number(body.revision)<1||typeof body.contentSha256!=='string'||!/^[a-f0-9]{64}$/.test(body.contentSha256))throw new DomainError('INVALID_INPUT','Agent版本引用无效',400,true);
      if(!etag)throw new DomainError('PRECONDITION_REQUIRED','缺少If-Match',428,true);
      return run(projectId,id,'adopt-agent',key,body,async input=>{
        editable(input);if((d.present(input.session) as {writeETag:string}).writeETag!==etag)throw new DomainError('WRITE_CONFLICT','会话已变化，请重新读取',409,true);
        if(input.session.agentId!==body.agentId)throw new DomainError('ROLE_BINDING_INVALID','只能采用同一Agent的新版本',409,true);
        const role=requireRole(d.catalog.getAgentVersion(body.agentId as string,Number(body.revision),String(body.contentSha256)),'project',projectId);
        if(!d.sessions.adoptAgent)throw new DomainError('SCHEMA_INCOMPATIBLE','会话版本写入能力不可用',409,true);
        const result=d.sessions.adoptAgent(id,input.session,role);return d.present(result);
      });
    },
    fork(projectId:string,id:string,body:Record<string,unknown>,key:string) {
      exactFields(body,['entryId']);if(typeof body.entryId!=='string'||!body.entryId||body.entryId.length>128)throw new DomainError('INVALID_INPUT','请选择有效节点',400,true);
      const entryId=body.entryId,newId=createdSessionId(projectId,key,id);
      return run(projectId,id,'fork',key,{entryId},async input=>{
        editable(input);
        const token=operationIdentity(projectId,id,'fork',key),digest=hash(canonical({entryId}));
        const existing=d.sessions.get(newId);
        if(existing){if(existing.projectId!==projectId||existing.createRequestSha256!==digest)throw new DomainError('IDEMPOTENCY_CONFLICT','派生请求内容冲突',409,true);return d.present(existing);}
        const nativeRef=await d.runtime.fork(input,entryId,join(process.cwd(),'.data','project-session-forks',randomUUID()));
        d.runtime.validateForkCandidate(input,nativeRef,entryId);
        return d.present(d.sessions.create({projectId,purpose:input.session.purpose,agentId:input.session.agentId,agentSnapshot:input.session.agentSnapshot,mcpIds:[],mcpSnapshots:[],stableId:newId,nativeRef,createRequestKeyHash:token,createRequestSha256:digest}));
      });
    },
    async export(projectId:string,id:string,format:string,range:string) {
      if(!['html','jsonl'].includes(format)||!['tree','branch'].includes(range))throw new DomainError('INVALID_INPUT','导出格式或范围无效',400,true);
      try{return await d.runtime.export(scope(projectId,id),format as 'html'|'jsonl',range as 'tree'|'branch');}catch(error){if(error instanceof DomainError&&['NOT_FOUND','NO_NATIVE_REF'].includes(error.code))throw error;throw new DomainError('SESSION_EXPORT_FAILED','无法生成完整导出，请重试或核对原生历史',500,true);}
    },
    async open(projectId:string,id:string,key:string) {
      scope(projectId,id);operationIdentity(projectId,id,'open',key);
      try{d.assertWritable();}catch(error){if(error instanceof DomainError&&error.code==='SCHEMA_INCOMPATIBLE')return {...await d.execution.open(id,key,true) as object,status:'unavailable',outcome:error.code};throw error;}
      return d.execution.open(id,key);
    },
    accept(projectId:string,id:string,body:Record<string,unknown>,key:string,lease:string|null) {
      exactFields(body,['content','references','webSearch','toolSearch','toolOptions']);
      const fixed = guestFixedTools(body);
      const options = fixed ?? parseToolOptions(body.toolOptions);
      for(const field of ['webSearch','toolSearch'])if(body[field]!==undefined&&typeof body[field]!=='boolean')throw new DomainError('INVALID_INPUT',`${field}必须为布尔值`,400,true);
      if(typeof body.content!=='string'||!body.content.trim())throw new DomainError('INVALID_INPUT','消息不能为空',400,true);
      if(Buffer.byteLength(body.content)>32768)throw new DomainError('REQUEST_TOO_LARGE','消息不得超过32KiB',413,true);
      const input=scope(projectId,id);d.execution.assertLease(id,lease);d.assertWritable();editable(input);
      const caller=currentIdentity();const guest=caller&&caller.user.name!=='admin'?{userId:caller.user.id,revision:caller.user.revision}:undefined;
      const operationId=operationIdentity(projectId,id,'message',key),payload={content:body.content,references:body.references??[],...(body.webSearch===true?{webSearch:true}:{}),...(fixed ? { guest } : body.toolSearch === true ? { toolSearch: true } : {}),...(fixed?{guestTools:options}:toolOptionsForDigest(options,body.toolSearch===true))};
      const digest=hash(canonical(payload)),prior=requests.get(operationId);
      if(prior){if(prior.digest!==digest)throw new DomainError('IDEMPOTENCY_CONFLICT','请求键已用于不同消息',409,true);if(prior.error)throw prior.error;return prior.promise;}
      if(sessionLocks.has(id)||preparingTools.has(id))throw new DomainError('SESSION_BUSY','会话正在执行',409,true);
      if(!d.runtime.getHandle(id))throw new DomainError('RUNTIME_NOT_OPEN','会话运行连接已失效，请重新连接后发送，输入和文件将保留',409,true);
      if(body.webSearch===true){const handle=d.runtime.getHandle(id);if(!handle||!d.runtime.validateWebSearch)throw new DomainError('WEB_SEARCH_UNSUPPORTED','当前运行时不支持服务端搜索，请关闭联网搜索',422,true);d.runtime.validateWebSearch(handle);}
      if(!fixed&&body.toolSearch===true){if(!d.runtime.validateToolSearch)throw new DomainError('TOOL_SEARCH_UNAVAILABLE','当前运行时未装配工具搜索，请关闭工具搜索或重启服务',422,true);d.runtime.validateToolSearch();}
      const content = body.content;
      const start = (tools?: ToolRun) => {
        const result={accepted:true,sessionId:id,operationId};
        const request={digest,promise:Promise.resolve(result),error:undefined as unknown};
        requests.set(operationId,request);
        let finish!:()=>void;const done=new Promise<void>(resolve=>{finish=resolve;});active.set(operationId,done);
        try {
          if(guest)userActivities.track(guest.userId,{abort(){void bindIdentity(caller,()=>d.execution.interrupt(id)).catch(()=>{});},done});
          d.execution.accept(id,content,body.references,error=>{request.error=error;active.delete(operationId);finish();},body.webSearch===true,body.toolSearch===true,tools);
        }catch(error){request.error=error;active.delete(operationId);finish();throw error;}
        return result;
      };
      if (!options) return start();
      if (!d.prepareTools) throw new DomainError('TOOL_UNAVAILABLE','当前运行时未装配工具选择',409,true);
      acquireSession(id);
      preparingTools.add(id);let preparationLocked=true;
      const preparation=Promise.resolve().then(()=>d.prepareTools!(options, fixed ? false : body.toolSearch === true, () => fixed ? { read: [scope(projectId, id).workingDirectory, userDirectoryFor(caller!.user.name)], write: [userDirectoryFor(caller!.user.name)] } : [scope(projectId, id).workingDirectory], fixed ? guestRuntimeCatalog() : undefined)).then(tools => {
        d.execution.assertLease(id, lease);
        d.assertWritable();
        editable(scope(projectId, id));

        if (!d.runtime.getHandle(id)) throw new DomainError('RUNTIME_NOT_OPEN','会话运行连接已失效，请重新连接后发送，输入和文件将保留',409,true);
        // Transfer to execution synchronously, without an await between locks.
        releaseSession(id);preparationLocked=false;
        return start(tools);
      }).finally(() => {if(preparationLocked)releaseSession(id);preparingTools.delete(id);});
      requests.set(operationId,{digest,promise:preparation});
      return preparation;
    },
    steer(projectId:string,id:string,body:Record<string,unknown>,key:string,lease:string|null) {
      exactFields(body,['content']);
      if(typeof body.content!=='string'||!body.content.trim())throw new DomainError('INVALID_INPUT','纠正内容不能为空',400,true);
      if(Buffer.byteLength(body.content)>32768)throw new DomainError('REQUEST_TOO_LARGE','纠正内容不得超过32KiB',413,true);
      const input=scope(projectId,id);d.execution.assertLease(id,lease);editable(input);
      const content=body.content,operationId=operationIdentity(projectId,id,'steer',key);
      const result=()=>({accepted:true,sessionId:id,operationId,delivery:'steer' as const});
      return run(projectId,id,'steer',key,{content},async()=>{
        if(!d.execution.steer)throw new DomainError('SESSION_NOT_RUNNING','当前运行时不支持纠正',409,true);
        await d.execution.steer(id,content);
        return result();
      },true);
    },
    async delete(projectId:string,id:string){scope(projectId,id,true);d.assertWritable();if(!d.execution.deleteSession)throw new DomainError('SCHEMA_INCOMPATIBLE','删除能力不可用',409,true);return d.execution.deleteSession(projectId,id);},
    interrupt(projectId:string,id:string,key:string) {
      scope(projectId,id);operationIdentity(projectId,id,'interrupt',key);d.assertWritable();
      return d.execution.interrupt(id).then(()=>d.present(d.sessions.get(id)!));
    },
    restore(projectId:string,id:string,key:string) {
      scope(projectId,id);operationIdentity(projectId,id,'restore',key);d.assertWritable();
      return d.execution.restore(id).then(value=>d.present(value));
    },
  };
}
