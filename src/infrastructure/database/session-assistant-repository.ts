import type Database from 'better-sqlite3';
import {DomainError} from '@/domain/errors';
import {currentETag} from '@/domain/assistant';
import {currentIdentity} from '@/application/user-actor';
import type {AssistantIdentity,SessionAssistantStore} from '@/application/ports/session-assistant';

export function sessionAssistantId(row:Record<string,unknown>) {
  if (typeof row.assistant_id !== 'string' || !row.assistant_id) {
    throw new DomainError('SCHEMA_INCOMPATIBLE','会话表缺少当前助手字段，请先完成数据库迁移',409,true);
  }
  return row.assistant_id;
}

export function createSessionAssistantStore(db:Database.Database,assertWritable:()=>void=()=>{}):SessionAssistantStore {
  function selection(value:AssistantIdentity) {
    const user=currentIdentity()?.user;
    const guest=user && user.name!=='admin' ? user : null;
    const kind=guest ? 'guest' : 'admin';
    const table=guest ? 'guest_sessions' : value.scope==='project' ? 'sessions' : 'workspace_sessions';
    const owner=value.scope==='project' ? 'project_id' : 'workspace_id';
    const where=`id=? AND ${owner}=?`+(guest ? ' AND user_id=? AND scope=?' : '');
    const params=[value.sessionId,value.ownerId,...(guest ? [guest.id,value.scope] : [])];
    const row=db.prepare(`SELECT * FROM ${table} WHERE ${where}`).get(...params) as Record<string,unknown>|undefined;
    if (!row) throw new DomainError('NOT_FOUND','会话不存在',404,true);
    const assistantId=sessionAssistantId(row);
    return {table,where,params,row,assistantId,writeETag:currentETag({kind,...value,assistantId})};
  }
  return {
    read(value) {
      const {assistantId,writeETag}=selection(value);
      const agent=db.prepare('SELECT name,status FROM agents WHERE id=?').get(assistantId) as {name:string;status:string}|undefined;
      return {assistantId,name:agent?.name??'助手不可用',available:agent?.status==='active',writeETag};
    },
    write(value,assistantId,etag,afterUpdate) {
      assertWritable();
      return db.transaction(()=>{
        const current=selection(value);
        if (!etag) throw new DomainError('PRECONDITION_REQUIRED','缺少If-Match',428,true);
        if (current.writeETag!==etag) throw new DomainError('WRITE_CONFLICT','会话选择已变化',409,true);
        validateSessionAssistant(db,value,assistantId,current.row);
        db.prepare(`UPDATE ${current.table} SET assistant_id=? WHERE ${current.where}`).run(assistantId,...current.params);
        afterUpdate?.();
        return this.read(value);
      }).immediate();
    }
  };
}

export function validateSessionAssistant(db:Database.Database,value:Pick<AssistantIdentity,'scope'|'ownerId'>,assistantId:string,row:Record<string,unknown>){
 const agent=db.prepare('SELECT scope,project_id,workspace_id,all_projects,status FROM agents WHERE id=?').get(assistantId) as Record<string,unknown>|undefined;
 if(!agent&&['agent_default','agent_plain'].includes(assistantId))throw new DomainError('ASSISTANT_CONFIGURATION_ERROR','内置助手缺失',503,true);
 if(!agent||agent.status!=='active')throw new DomainError('ASSISTANT_UNAVAILABLE','助手不可用',409,true);
 if(agent.scope==='builtin'||agent.scope==='general')return;
 if(agent.scope!==value.scope||(value.scope==='project'?agent.project_id:agent.workspace_id)!==value.ownerId)throw new DomainError('SCOPE_MISMATCH','助手不属于当前范围',409,true);
 if(value.scope==='workspace'&&!agent.all_projects&&!db.prepare('SELECT 1 FROM agent_project_contents WHERE agent_id=? AND project_id=?').get(assistantId,row.default_project_id))throw new DomainError('PRIMARY_PROJECT_OUTSIDE_SCOPE','主项目不在助手范围内',409,true);
}
