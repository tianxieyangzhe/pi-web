import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import {DomainError} from '@/domain/errors';
import {RECENT_PROJECT_ID,PLAIN_ASSISTANT_ID} from '@/domain/recent-project';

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
 const agent=db.prepare('SELECT name,status,scope,prompt_mode FROM agents WHERE id=?').get(PLAIN_ASSISTANT_ID) as {name:string;status:string;scope:string;prompt_mode:string}|undefined;
 if(!agent||agent.name!=='素白'||agent.status!=='active'||agent.scope!=='builtin'||agent.prompt_mode!=='empty')throw new DomainError('ASSISTANT_CONFIGURATION_ERROR','素白助手配置缺失或无效',503,true);
 const date=new Date().toISOString();
 db.transaction(()=>{
  if(!existing)db.prepare("INSERT INTO projects(id,name,description,kind,root_path,status,created_at,updated_at) VALUES(?,?,?,'general',?,'active',?,?)").run(RECENT_PROJECT_ID,'日常','最近会话的默认工作目录',directory,date,date);
 })();
}
