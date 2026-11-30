import 'server-only';
import { createHash,randomUUID } from 'node:crypto';
import { closeSync,fsyncSync,mkdirSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync } from 'node:fs';
import path from 'node:path';
import { DomainError } from '@/domain/errors';
import type { SessionArchiveIdentity,SessionArchiveStore } from '@/application/ports/session-archive';
import { applicationConfigRoot } from '../application-config-root';
export function createSessionArchiveStore(root=path.join(applicationConfigRoot,'.data')):SessionArchiveStore {
  const folder=path.join(root,'session-archives');
  const file=(key:SessionArchiveIdentity)=>path.join(folder,createHash('sha256').update(JSON.stringify([key.scope,key.ownerId,key.sessionId,key.userId])).digest('hex')+'.json');
  const sync=(directory:string)=>{const fd=openSync(directory,'r');try{fsyncSync(fd);}finally{closeSync(fd);}};
  return {get(key){
    try{const value=JSON.parse(readFileSync(file(key),'utf8'));if(Object.keys(value).sort().join(',')!=='archived,ownerId,scope,sessionId,userId,version'||value.version!==1||typeof value.archived!=='boolean'||value.scope!==key.scope||value.ownerId!==key.ownerId||value.sessionId!==key.sessionId||value.userId!==key.userId)throw Error('invalid archive');return value.archived;}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw new DomainError('SESSION_ARCHIVE_READ_FAILED','会话归档记录读取失败',503,true);}
  },set(key,archived){let temporary:string|undefined;
    try{mkdirSync(folder,{recursive:true,mode:0o700});sync(root);temporary=file(key)+'.'+randomUUID()+'.tmp';const fd=openSync(temporary,'wx',0o600);try{writeFileSync(fd,JSON.stringify({version:1,...key,archived})+'\n');fsyncSync(fd);}finally{closeSync(fd);}renameSync(temporary,file(key));temporary=undefined;sync(folder);}
    catch{throw new DomainError('SESSION_ARCHIVE_WRITE_FAILED','会话归档保存失败，请刷新列表核对后重试',503,true);}
    finally{if(temporary)try{unlinkSync(temporary);}catch{/* Keep original record. */}}
  }};
}
export const sessionArchiveStore=createSessionArchiveStore();
