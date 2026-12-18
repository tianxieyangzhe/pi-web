import type Database from 'better-sqlite3';
import {DomainError} from '@/domain/errors';
export function renameScopeAssistant(db:Database.Database,kind:'project'|'workspace',id:string,name:string){
 const column=kind==='project'?'project_id':'workspace_id';
 const current=db.prepare(`SELECT id FROM agents WHERE scope=? AND ${column}=? AND is_scope_default=1`).get(kind,id) as {id:string}|undefined;
 if(!current)return;
 if(db.prepare(`SELECT 1 FROM agents WHERE scope=? AND ${column}=? AND name=? AND id!=?`).get(kind,id,name,current.id))throw new DomainError('WRITE_CONFLICT','新名称与本范围已有助手冲突',409,true);
 if(['默认','素白'].includes(name))throw new DomainError('WRITE_CONFLICT','范围助手名称不能与内置助手冲突',409,true);
 db.prepare('UPDATE agents SET name=?,updated_at=? WHERE id=?').run(name,new Date().toISOString(),current.id);
}
export function removeAssistantProject(db:Database.Database,workspaceId:string,projectId:string){
 const subsets=db.prepare('SELECT a.id FROM agents a JOIN agent_project_contents c ON c.agent_id=a.id WHERE a.workspace_id=? AND c.project_id=? AND a.all_projects=0').all(workspaceId,projectId) as Array<{id:string}>;
 for(const agent of subsets){const count=db.prepare('SELECT count(*) AS n FROM agent_project_contents WHERE agent_id=?').get(agent.id) as {n:number};if(count.n<=1)throw new DomainError('ASSISTANT_IN_USE','成员移除会使助手范围为空，请先调整助手',409,true);}
 db.prepare('DELETE FROM agent_project_contents WHERE workspace_id=? AND project_id=?').run(workspaceId,projectId);
}
