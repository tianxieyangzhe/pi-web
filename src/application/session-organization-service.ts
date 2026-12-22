import { DomainError } from '@/domain/errors';
import { digest } from '@/domain/workspace';
import { currentIdentity } from './user-actor';
import { assertSessionAvailable } from './session-lock';
import { applicationChanges } from './application-changes';
import type { SessionArchiveStore } from './ports/session-archive';
export function createSessionOrganization(scope:'project'|'workspace',store:SessionArchiveStore|undefined,records:{list:(ownerId:string)=>Array<{id:string;createdAt:string}>;reorder?:(ownerId:string,id:string,beforeId:string|null,eligibleIds:string[])=>void;assertWritable?:(id:string)=>void}) {
  function identity(ownerId:string,sessionId:string){const actor=currentIdentity();return {scope,ownerId,sessionId,userId:actor&&actor.user.name!=='admin'?actor.user.id:null};}
  function view(ownerId:string,value:{id:string;createdAt:string}){
    const key=identity(ownerId,value.id),archived=store?.get(key)??false;
    return {archived,organizationETag:'"'+digest({...key,createdAt:value.createdAt,archived})+'"'};
  }
  return {view,change(ownerId:string,id:string,body:Record<string,unknown>,etag:string){
    assertSessionAvailable(id);
    records.assertWritable?.(id);
    if(!store)throw new DomainError('SERVICE_RESTART_REQUIRED','请重新加载会话整理服务',503,true);
    const all=records.list(ownerId),value=all.find(item=>item.id===id);
    if(!value)throw new DomainError('NOT_FOUND','会话不存在',404,true);
    const previous=view(ownerId,value);
    if(!etag)throw new DomainError('PRECONDITION_REQUIRED','缺少If-Match，请刷新会话列表',428,true);
    if(etag!==previous.organizationETag)throw new DomainError('WRITE_CONFLICT','会话整理状态已变化，请刷新列表',409,true);
    if(Object.keys(body).length!==1)throw new DomainError('INVALID_INPUT','请选择一种会话整理操作',400,true);
    if('archived' in body&&typeof body.archived==='boolean')store.set(identity(ownerId,id),body.archived);
    else if('beforeId' in body&&(body.beforeId===null||typeof body.beforeId==='string'&&body.beforeId.length>0)){
      const beforeId=body.beforeId as string|null;
      const target=beforeId===null?null:all.find(item=>item.id===beforeId);
      if(beforeId!==null&&!target)throw new DomainError('NOT_FOUND','目标会话不存在',404,true);
      if(target&&view(ownerId,target).archived!==previous.archived)throw new DomainError('WRITE_CONFLICT','只能在同一归档组内调整顺序',409,true);
      if(!records.reorder)throw new DomainError('SERVICE_RESTART_REQUIRED','请重新加载会话排序服务',503,true);
      const eligible = all.filter(item => view(ownerId, item).archived === previous.archived).map(item => item.id);
      // Rebalancing ranks may update any row in this archive group.
      for (const member of eligible) records.assertWritable?.(member);
      records.reorder(ownerId, id, beforeId, eligible);
    }else throw new DomainError('INVALID_INPUT','会话整理参数无效',400,true);
    const result=records.list(ownerId).find(item=>item.id===id);
    if(!result)throw new DomainError('NOT_FOUND','会话不存在',404,true);
    applicationChanges.publish({topic:'sessions'});
    return view(ownerId,result);
  }};
}
