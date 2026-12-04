import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import {DomainError} from '@/domain/errors';
import {RECENT_PROJECT_ID,PLAIN_ASSISTANT_ID,plainAssistantDefinition} from '@/domain/recent-project';
import {writeAgentVersion} from '@/infrastructure/agents/agent-file-store.server';

export function prepareRecentProject(db:Database.Database,startupRoot:string,assertWritable:()=>void){
 assertWritable();
 const existing=db.prepare('SELECT * FROM projects WHERE id=?').get(RECENT_PROJECT_ID) as {root_path:string;name:string;status:string;kind:string}|undefined;
 const directory=existing?.root_path??path.join(fs.realpathSync(startupRoot),'daily');
 if(existing&&(existing.name!=='日常'||existing.kind!=='general'||existing.status!=='active'))throw new DomainError('PRESET_CONFLICT','日常项目身份冲突，请检查已有记录',409,true);
 if(!existing&&db.prepare('SELECT id FROM projects WHERE root_path=?').get(directory))throw new DomainError('PRESET_CONFLICT','daily目录已被其他项目使用',409,true);
 try{
  if(!existing&&!fs.existsSync(directory))fs.mkdirSync(directory,{mode:0o700});
  const stat=fs.lstatSync(directory);if(!stat.isDirectory()||stat.isSymbolicLink()||fs.realpathSync(directory)!==directory)throw Error();
 }catch{throw new DomainError('ROOT_UNAVAILABLE','日常项目目录不可用或为符号链接',409,true);}
 const agent=db.prepare('SELECT name,status,revision,kind,project_id,source_template_id FROM agents WHERE id=?').get(PLAIN_ASSISTANT_ID) as {name:string;status:string;revision:number;kind:string|null;project_id:string|null;source_template_id:string|null}|undefined;
 if(agent&&(agent.name!=='素白'||agent.status!=='active'||agent.revision!==1||agent.kind!=='project'||agent.project_id!==null||agent.source_template_id!==null))throw new DomainError('PRESET_CONFLICT','素白助手身份冲突',409,true);
 const version=writeAgentVersion({agentId:PLAIN_ASSISTANT_ID,revision:1,kind:'project',name:'素白',description:'不预设系统提示词，自由开始对话。',definition:plainAssistantDefinition});
 const date=new Date().toISOString();
 db.transaction(()=>{
  if(agent){const row=db.prepare('SELECT content_sha256 FROM agents WHERE id=?').get(PLAIN_ASSISTANT_ID) as {content_sha256:string};if(row.content_sha256!==version.contentSha256)throw new DomainError('PRESET_CONFLICT','素白助手版本冲突',409,true);}
  else db.prepare("INSERT INTO agents(id,name,description,kind,project_id,source_template_id,definition_json,extension_json,policy_json,revision,content_sha256,status,created_at,updated_at) VALUES(?,?,?,'project',NULL,NULL,NULL,'{}','{}',1,?,'active',?,?)").run(PLAIN_ASSISTANT_ID,'素白','不预设系统提示词，自由开始对话。',version.contentSha256,date,date);
  if(!existing)db.prepare("INSERT INTO projects(id,name,description,kind,root_path,status,created_at,updated_at) VALUES(?,?,?,'general',?,'active',?,?)").run(RECENT_PROJECT_ID,'日常','最近会话的默认工作目录',directory,date,date);
 })();
}
