import { createSessionOrganization } from './session-organization-service';
import { isRoleSnapshot, snapshotReference } from '@/domain/agent-definition';
import { DomainError } from '@/domain/errors';
import type { Session, JsonObject } from '@/domain/models';
import type { SessionActions, ActionName } from '@/domain/session-tools';
import type { ProjectRepositoryPort } from './ports/catalog';
import type { SessionRepositoryPort } from './ports/core';
import { canonical, hash } from '@/domain/project-operations';
import { createdSessionId, operationIdentity } from './session-operation-identity';
import { assertSessionAvailable, isSessionDeleting, sessionLocks } from './session-lock';
import { assertVisibleProject } from './user-actor';

import {RECENT_PROJECT_ID,PLAIN_ASSISTANT_ID} from '@/domain/recent-project';

export function exactFields(body: Record<string,unknown>, allowed: string[]) {
  if(Object.keys(body).some(key=>!allowed.includes(key)))throw new DomainError('INVALID_INPUT','请求包含不支持的字段',400,true);
}
export function parseSessionCreation(body: Record<string,unknown>) {
  exactFields(body,['agentId','purpose']);
  if(body.agentId!==undefined&&(typeof body.agentId!=='string'||!body.agentId.trim())||body.purpose!==undefined&&(typeof body.purpose!=='string'||Array.from(body.purpose).length>500))throw new DomainError('INVALID_INPUT','会话创建参数无效',400,true);
  return { agentId: typeof body.agentId==='string'?body.agentId.trim():null, purpose: typeof body.purpose==='string'?body.purpose.trim():'' };
}
export function createProjectSessionService(dependencies: {
  projects: ProjectRepositoryPort; sessions: SessionRepositoryPort;
  role?: (agentId: string, projectId: string) => import('@/domain/models').AgentSnapshot;
  archives?:import('./ports/session-archive').SessionArchiveStore;
  openHistory?:import('./ports/session-open-history').SessionOpenHistory;
  preview?:(session:Session)=>import('@/domain/session-preview').SessionPreview;
  hasLease?: (sessionId:string)=>boolean;
  operationRunning?: (operationId:string)=>boolean;
  writable?: ()=>boolean;
  releaseHandle?:(id:string)=>Promise<void>;
}) {
  const {projects,sessions}=dependencies;
  const organization=createSessionOrganization('project',dependencies.archives,{list:ownerId=>{project(ownerId);return sessions.listForProject(ownerId);},reorder:sessions.reorderCreatedAt?(...args)=>sessions.reorderCreatedAt!(...args):undefined});
  function project(id:string,active=false) {assertVisibleProject(id);const value=projects.get(id);if(!value)throw new DomainError('NOT_FOUND','项目不存在',404,true);if(active&&value.status!=='active')throw new DomainError('PROJECT_UNAVAILABLE','项目当前不可用',409,true);return value;}
  function get(projectId:string,id:string) {project(projectId);const value=sessions.get(id);if(!value||value.projectId!==projectId)throw new DomainError('NOT_FOUND','会话不存在',404,true);assertSessionAvailable(id);return value;}
  function present(value:Session) {
    const busy=sessionLocks.has(value.id),active=project(value.projectId).status==='active',lease=!!dependencies.hasLease?.(value.id),compatible=dependencies.writable?.()!==false;
    const history=!!value.nativeRef;
    const permission=(name:ActionName):{allowed:boolean;reason:string|null}=>{
      let reason:string|null=null;
      if(isSessionDeleting(value.id))reason='SESSION_BUSY';
      else if(name==='delete')reason=compatible?null:'SCHEMA_INCOMPATIBLE';
      else if(name==='export')reason=history?null:'NO_NATIVE_REF';
      else if(!compatible)reason='SCHEMA_INCOMPATIBLE';
      else if(name==='interrupt')reason=['starting','running','interrupting'].includes(value.state)?null:'SESSION_NOT_RUNNING';
      else if(name==='cancelCompaction')reason=busy?null:'COMPACTION_NOT_RUNNING';
      else if(name==='steer')reason=!active?'PROJECT_UNAVAILABLE':!lease?'RUNTIME_NOT_OPEN':value.state==='running'&&busy?null:'SESSION_NOT_RUNNING';
      else if(busy)reason='SESSION_BUSY';
      else if(name==='fork')reason=!active?'PROJECT_UNAVAILABLE':!history?'NO_NATIVE_REF':null;
      else if(name==='restore')reason=history?null:'NO_NATIVE_REF';
      else if(!active)reason='PROJECT_UNAVAILABLE';
      else if(['send','switchModel','compact'].includes(name)&&!lease)reason='RUNTIME_NOT_OPEN';
      else if(name==='send'&&value.state==='unavailable')reason='MODEL_UNAVAILABLE';
      else if(name==='adoptAgent'&&!value.agentId)reason='ROLE_BINDING_INVALID';
      return {allowed:reason===null,reason};
    };
    const names:ActionName[]=['send','steer','interrupt','end','restore','delete','compact','cancelCompaction','switchModel','fork','export','adoptAgent'];
    const snapshot=value.agentSnapshot;
    const safeSnapshot=snapshot&&isRoleSnapshot(snapshot)?snapshotReference(snapshot):snapshot?{agentId:value.agentId!,revision:snapshot.revision,legacy:true as const}:null;
    const persisted={id:value.id,projectId:value.projectId,purpose:value.purpose,agentId:value.agentId,agentSnapshot:safeSnapshot,status:lease?'open' as const:'closed' as const,createdAt:value.createdAt,updatedAt:value.updatedAt};
    const {status:_,...facts}=persisted;
    return {...persisted,...organization.view(value.projectId,value),lastOpenedAt:dependencies.openHistory?.get({scope:'project',ownerId:value.projectId,sessionId:value.id})??null,...(dependencies.preview?.(value)??{lastUserInput:null,lastActivityAt:value.createdAt,previewUnavailable:false}),writeETag:'"'+hash(canonical(facts))+'"',allowedActions:Object.fromEntries(names.map(name=>[name,permission(name)])) as SessionActions};
  }
  function createRecord(projectId:string,body:Record<string,unknown>,key:string) {
    const value=project(projectId,true),input=parseSessionCreation(body),id=createdSessionId(projectId,key);
    if(projectId===RECENT_PROJECT_ID&&!input.agentId)input.agentId=PLAIN_ASSISTANT_ID;
    if(dependencies.writable?.()===false)throw new DomainError('SCHEMA_INCOMPATIBLE','旧数据库只读，升级需要另行授权',409,true);
    const token=operationIdentity(projectId,id,'create',key),digest=hash(canonical(input));
    const existing=sessions.get(id);
    if(existing){if(existing.createRequestKeyHash!==token||existing.createRequestSha256!==digest)throw new DomainError('IDEMPOTENCY_CONFLICT','创建请求内容冲突',409,true);return present(existing);}
    const role=input.agentId&&dependencies.role?dependencies.role(input.agentId,value.id):null;
    return present(sessions.create({projectId,purpose:input.purpose,agentId:input.agentId,agentSnapshot:role,mcpIds:[],mcpSnapshots:[],stableId:id,createRequestKeyHash:token,createRequestSha256:digest}));
  }

  return {
    organize(projectId:string,id:string,body:Record<string,unknown>,etag:string){get(projectId,id);if(dependencies.writable?.()===false)throw new DomainError('SCHEMA_INCOMPATIBLE','数据库不可写',409,true);return organization.change(projectId,id,body,etag);},
    list(projectId:string){project(projectId);return sessions.listForProject(projectId).map(value=>present(value));},get,
    summary(projectId:string,id:string){return present(get(projectId,id));},present,
    create: createRecord,
    async end(projectId:string,id:string,_key:string) {
      const value=get(projectId,id);
      assertSessionAvailable(id);
      if(sessionLocks.has(id))throw new DomainError('SESSION_BUSY','请先停止回答或压缩',409,true);
      await dependencies.releaseHandle?.(id);return present(sessions.get(id)!);
    },
  };
}
