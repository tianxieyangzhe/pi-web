import {DomainError} from '@/domain/errors';
import {operationIdentity} from './session-operation-identity';
import {emptyInspection,type NativeContextInspection} from '@/domain/native-context';
import type {SessionRepositoryPort} from './ports/core';
import type {ProjectRepositoryPort} from './ports/catalog';
import type {PiRuntimePort,PiSessionHandle} from './ports/pi-runtime';
import type {PiContextPort} from './ports/pi-context';
import {assertVisibleProject} from './user-actor';
import {releaseSession,assertSessionAvailable,acquireSession,sessionLocks} from './session-lock';

type CompactionOperation={id:string;running:boolean;cancelRequested:boolean;cancelled:boolean;error:string|null;handle?:PiSessionHandle};
export function createNativeContextService(deps:{sessions:SessionRepositoryPort;projects:ProjectRepositoryPort;runtime:PiRuntimePort & PiContextPort;assertWritable:()=>void;changed?:(id:string)=>void;assertLease?:(id:string,lease:string|null)=>void}) {
  const operations=new Map<string,CompactionOperation>();
  const cleared=new Map<string,Promise<void>>();
  function scope(projectId:string,sessionId:string){
    const session=deps.sessions.get(sessionId),project=deps.projects.get(projectId);
    if(!session||!project||session.projectId!==projectId)throw new DomainError('NOT_FOUND','Session 不存在',404,true);
    assertSessionAvailable(sessionId);
    return {session,project,input:{session,workingDirectory:project.rootPath,allowProjectWrite:false,projectSession:true}};
  }
  async function inspect(projectId:string,sessionId:string):Promise<NativeContextInspection>{
    const value=scope(projectId,sessionId);let result:NativeContextInspection;
    try{result=await deps.runtime.inspect(value.input);}catch{result=emptyInspection('原生 Session 无法恢复');}
    const operation=operations.get(sessionId);
    result.sessionState=value.session.state;
    result.compactionState=operation?.running?'running':operation?.error?'failed':operation?.cancelled?'cancelled':'idle';
    result.canCancelCompaction=!!operation?.running&&!!operation.handle&&!operation.cancelRequested;
    result.error=operation?.error?{code:'COMPACTION_FAILED',message:operation.error,recoverable:true}:null;
    if(value.project.status!=='active'||sessionLocks.has(sessionId)){
      result.canCompact=false;result.canClear=false;
      result.unavailableReason=operation?.running?(operation.cancelRequested?'正在取消压缩':'正在压缩上下文'):'项目只读或会话正在运行';
      result.clearUnavailableReason='项目只读或会话正在运行';
    }
    return result;
  }
  return {
    inspect,
    content(projectId:string,sessionId:string){
      assertVisibleProject(projectId);scope(projectId,sessionId);
      if(!deps.runtime.readContextContent)throw new DomainError('SERVICE_RESTART_REQUIRED','请重新加载服务以查看当前上下文',503,true);
      return deps.runtime.readContextContent(sessionId);
    },
    running:(operationId:string)=>[...operations.values()].some(value=>value.running&&value.id===operationId),
    async compact(projectId:string,sessionId:string,key:string,lease:string|null=null){
      deps.assertWritable();const value=scope(projectId,sessionId);deps.assertLease?.(sessionId,lease);
      const operationId=operationIdentity(projectId,sessionId,'compact',key);
      const current=operations.get(sessionId);
      if(current?.id===operationId)return {operationId,inspection:await inspect(projectId,sessionId)};
      if(value.project.status!=='active'||!value.session.nativeRef)throw new DomainError('SESSION_BUSY','Session 当前不能压缩',409,true);
      acquireSession(sessionId);
      const operation:CompactionOperation={id:operationId,running:true,cancelRequested:false,cancelled:false,error:null};operations.set(sessionId,operation);
      try{
        const handle=deps.runtime.getHandle(sessionId);if(!handle)throw new DomainError('RUNTIME_NOT_OPEN','请先打开项目会话',409,true);
        const preflight=await deps.runtime.inspect(value.input);
        if(!preflight.canCompact)throw new DomainError('NOTHING_TO_COMPACT',preflight.unavailableReason??'原生会话无需压缩',409,true);
        assertSessionAvailable(sessionId);operation.handle=handle;
        void deps.runtime.compact(handle).catch(error=>{
          if(operation.cancelRequested&&error instanceof DomainError&&error.code==='REQUEST_ABORTED')operation.cancelled=true;
          else operation.error=error instanceof Error?error.message:'原生压缩失败';
        }).finally(()=>{operation.running=false;releaseSession(sessionId);deps.changed?.(sessionId);});
      }catch(error){operations.delete(sessionId);releaseSession(sessionId);throw error;}
      return {operationId,inspection:await inspect(projectId,sessionId)};
    },
    async clear(projectId:string,sessionId:string,key:string,lease:string|null=null){
      deps.assertWritable();const value=scope(projectId,sessionId);deps.assertLease?.(sessionId,lease);
      const token=operationIdentity(projectId,sessionId,'clear-context',key);
      const existing=cleared.get(token);if(existing){await existing;return {inspection:await inspect(projectId,sessionId)};}
      if(value.project.status!=='active')throw new DomainError('SESSION_BUSY','项目只读',409,true);
      acquireSession(sessionId);
      const work=Promise.resolve().then(async()=>{
        const handle=deps.runtime.getHandle(sessionId);
        if(!handle)throw new DomainError('RUNTIME_NOT_OPEN','请先打开会话',409,true);
        if(!deps.runtime.clearContext)throw new DomainError('SERVICE_RESTART_REQUIRED','清空上下文能力不可用',503,true);
        const preflight=await deps.runtime.inspect(value.input);
        if(!preflight.canClear)throw new DomainError('NOTHING_TO_CLEAR',preflight.clearUnavailableReason??'没有可清空的上下文',409,true);
        assertSessionAvailable(sessionId);deps.assertLease?.(sessionId,lease);
        await deps.runtime.clearContext(handle);
      }).finally(()=>{releaseSession(sessionId);deps.changed?.(sessionId);});
      cleared.set(token,work);await work;
      return {inspection:await inspect(projectId,sessionId)};
    },
    async cancel(projectId:string,sessionId:string,key:string){
      deps.assertWritable();scope(projectId,sessionId);
      const operationId=operationIdentity(projectId,sessionId,'compact-cancel',key),operation=operations.get(sessionId);
      if(!operation?.running||!operation.handle)throw new DomainError('COMPACTION_NOT_RUNNING','当前没有正在运行的压缩',409,true);
      if(!operation.cancelRequested){deps.runtime.cancelCompaction(operation.handle);operation.cancelRequested=true;}
      return {operationId,inspection:await inspect(projectId,sessionId)};
    },
  };
}
