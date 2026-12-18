import type Database from 'better-sqlite3';
import path from 'node:path';
import {observeRepository} from '@/application/application-changes';
import type {Agent} from '@/domain/models';
import {DomainError} from '@/domain/errors';
import {currentETag,contentNodes} from '@/domain/assistant';
import type {AgentRepositoryPort,AgentWrite} from '@/application/ports/catalog';
import {entityId,now} from './common';
export function createAgentRepository(db:Database.Database,assertWritable:()=>void=()=>{}):AgentRepositoryPort{
 function sessionTables(){
   const guest=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='guest_sessions'").get();
   return guest ? ['sessions','workspace_sessions','guest_sessions'] : ['sessions','workspace_sessions'];
 }
 function guard(){if(!(db.prepare('PRAGMA table_info(agents)').all() as Array<{name:string}>).some(c=>c.name==='prompt_mode'))throw new DomainError('SCHEMA_INCOMPATIBLE','助手存储尚未迁移到当前配置结构',409,true);
  const builtins=db.prepare("SELECT id,name,scope,status,prompt_mode,base_prompt,workspace_content_json,project_id,workspace_id FROM agents WHERE id IN('agent_default','agent_plain')").all() as Array<Record<string,unknown>>;
  if(builtins.length!==2||builtins.some(a=>a.scope!=='builtin'||a.status!=='active'||a.project_id!==null||a.workspace_id!==null||a.name!==(a.id==='agent_plain'?'素白':'默认')||a.prompt_mode!==(a.id==='agent_plain'?'empty':'inherit')||a.base_prompt!==''||a.workspace_content_json!=='[]'))throw new DomainError('ASSISTANT_CONFIGURATION_ERROR','内置助手缺失或配置无效',503,true);
 }
 function map(row:Record<string,unknown>):Agent{
  const contents=(db.prepare('SELECT project_id,content_json FROM agent_project_contents WHERE agent_id=? ORDER BY project_id').all(row.id) as Array<{project_id:string;content_json:string}>).map(c=>({projectId:c.project_id,content:contentNodes(JSON.parse(c.content_json))}));
  const scope=row.scope as Agent['scope'];
  return {id:String(row.id),name:String(row.name),description:row.description as string|null,scope,source:scope==='builtin'||scope==='general'?null:scope==='project'?{kind:'project',projectId:String(row.project_id)}:{kind:'workspace',workspaceId:String(row.workspace_id),projectIds:row.all_projects?null:contents.map(c=>c.projectId)},promptMode:row.prompt_mode as Agent['promptMode'],basePrompt:String(row.base_prompt),workspaceContent:contentNodes(JSON.parse(String(row.workspace_content_json)),65536),projectContents:contents,status:row.status as Agent['status'],isScopeDefault:!!row.is_scope_default,createdAt:String(row.created_at),updatedAt:String(row.updated_at)};
 }
 function content(agentId:string,input:AgentWrite){
  db.prepare('DELETE FROM agent_project_contents WHERE agent_id=?').run(agentId);
  const ids=input.source?.kind==='workspace'&&input.source.projectIds!==null?input.source.projectIds:input.projectContents.map(c=>c.projectId);
  for(const projectId of ids){const node=input.projectContents.find(c=>c.projectId===projectId);db.prepare('INSERT INTO agent_project_contents(agent_id,project_id,workspace_id,content_json) VALUES(?,?,?,?)').run(agentId,projectId,input.source?.kind==='workspace'?input.source.workspaceId:null,JSON.stringify(node?.content??[]));}
 }
 const repository:AgentRepositoryPort={
  atomic(work){assertWritable();guard();try{return db.transaction(work).immediate();}catch(error){if(error instanceof Error&&'code'in error&&error.code==='SQLITE_CONSTRAINT_UNIQUE'&&error.message.startsWith('UNIQUE constraint failed: agents.'))throw new DomainError('WRITE_CONFLICT','同范围助手名称或专用助手已存在，请重新读取',409,true);throw error;}},
  scope(source){guard();if(source.kind==='project'){const project=db.prepare("SELECT id,name,root_path FROM projects WHERE id=? AND status='active'").get(source.projectId) as {id:string;name:string;root_path:string}|undefined;if(!project)throw new DomainError('NOT_FOUND','项目不存在或不可用',404,true);return {name:project.name,projects:[{id:project.id,name:project.name,rootPath:project.root_path}]};}
   const workspace=db.prepare('SELECT name FROM workspaces WHERE id=?').get(source.workspaceId) as {name:string}|undefined;if(!workspace)throw new DomainError('NOT_FOUND','工作区不存在',404,true);
   const projects=(db.prepare('SELECT id,root_path FROM workspace_projects WHERE workspace_id=? ORDER BY ordinal,id').all(source.workspaceId) as Array<{id:string;root_path:string}>).map(p=>({id:p.id,name:path.basename(p.root_path)||path.parse(p.root_path).root,rootPath:p.root_path}));
   if(source.projectIds!==null&&source.projectIds.some(id=>!projects.some(p=>p.id===id)))throw new DomainError('SCOPE_MISMATCH','助手项目不属于工作区',409,true);return {name:workspace.name,projects};
  },
  list(){guard();return (db.prepare('SELECT * FROM agents ORDER BY name,id').all() as Record<string,unknown>[]).map(map);},
  get(id){guard();const row=db.prepare('SELECT * FROM agents WHERE id=?').get(id) as Record<string,unknown>|undefined;return row?map(row):null;},
  create(input){return this.atomic(()=>{const id=entityId('agent'),date=now();db.prepare('INSERT INTO agents(id,name,description,scope,project_id,workspace_id,prompt_mode,base_prompt,workspace_content_json,all_projects,is_scope_default,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,input.name,input.description,input.scope,input.source?.kind==='project'?input.source.projectId:null,input.source?.kind==='workspace'?input.source.workspaceId:null,input.promptMode,input.basePrompt,JSON.stringify(input.workspaceContent),input.source?.kind==='workspace'&&input.source.projectIds!==null?0:1,input.isScopeDefault?1:0,input.status,date,date);content(id,input);return this.get(id)!;});},
  update(id,patch,expected){return this.atomic(()=>{const current=this.get(id);if(!current)return null;if(currentETag(current)!==expected)throw new DomainError('WRITE_CONFLICT','助手已变化，请重新读取',409,true);if(current.scope==='builtin')throw new DomainError('PRESET_READ_ONLY','内置助手不能修改',403,true);
   const next={...current,...patch};if(next.scope!==current.scope||next.source?.kind!==current.source?.kind||next.source?.kind==='project'&&current.source?.kind==='project'&&next.source.projectId!==current.source.projectId||next.source?.kind==='workspace'&&current.source?.kind==='workspace'&&next.source.workspaceId!==current.source.workspaceId)throw new DomainError('SCOPE_MISMATCH','助手所属范围不可修改',409,true);
   if(next.source?.kind==='workspace'&&next.source.projectIds!==null){
     for(const table of sessionTables()){
       if(table==='sessions')continue;
       const rows=db.prepare(`SELECT DISTINCT default_project_id FROM ${table} WHERE assistant_id=?`).all(id) as {default_project_id:string}[];
       for(const row of rows)if(!next.source.projectIds.includes(row.default_project_id))throw new DomainError('ASSISTANT_IN_USE','新范围排除了已有会话主项目',409,true);
     }
   }
   db.prepare('UPDATE agents SET name=?,description=?,prompt_mode=?,base_prompt=?,workspace_content_json=?,all_projects=?,status=?,updated_at=? WHERE id=?').run(next.name,next.description,next.promptMode,next.basePrompt,JSON.stringify(next.workspaceContent),next.source?.kind==='workspace'&&next.source.projectIds!==null?0:1,next.status,new Date(Math.max(Date.now(),Date.parse(current.updatedAt)+1)).toISOString(),id);content(id,next);return this.get(id)!;});},
  delete(id,expected){return this.atomic(()=>{const current=this.get(id);if(!current)return false;if(current.scope==='builtin')throw new DomainError('PRESET_READ_ONLY','内置助手不能删除',403,true);if(currentETag(current)!==expected)throw new DomainError('WRITE_CONFLICT','助手已变化，请重新读取',409,true);
   for(const table of sessionTables())db.prepare(`UPDATE ${table} SET assistant_id='agent_default' WHERE assistant_id=?`).run(id);
   return db.prepare('DELETE FROM agents WHERE id=?').run(id).changes===1;});},
  isInUse(id){guard();return sessionTables().some(table=>!!db.prepare(`SELECT 1 FROM ${table} WHERE assistant_id=? LIMIT 1`).get(id));}
 };
 return observeRepository(repository,{create:['catalog'],update:['catalog'],delete:['catalog','sessions']});
}
