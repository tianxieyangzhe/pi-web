import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DomainError } from '@/domain/errors';
import { applicationConfigRoot } from '@/infrastructure/application-config-root';
import { documentText } from './document-text.server';
import type { CheckPath } from '@/application/ports/path-decision';
import { createPathDecision } from '@/application/path-decision-service';
import { nodePathIdentity } from '@/infrastructure/paths/path-identity.server';

const digest=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
export const sessionFilesRoot=path.join(applicationConfigRoot,'.data','session-files');
export function sessionFileDirectory(sessionId:string,root=sessionFilesRoot){
  if(!sessionId)throw new DomainError('REFERENCE_STORE_FAILED','附件缺少所属Pi会话身份',500,true);
  return path.join(root,digest(sessionId));
}
function directory(target:string){
  try{fs.mkdirSync(target,{mode:0o700});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
  const stat=fs.lstatSync(target);if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('附件目录身份无效');
}
function syncDirectory(target: string) {
  const fd = fs.openSync(target, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function immutable(target:string,bytes:Buffer,mutable=false){
  const temporary = `${target}.${randomUUID()}.tmp`;
  const fd = fs.openSync(temporary, 'wx', mutable ? 0o600 : 0o400);
  try {
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.linkSync(temporary, target); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink() || !stat.isFile() || !mutable && (stat.size !== bytes.length || !fs.readFileSync(target).equals(bytes))) throw Error('已有附件内容或身份不匹配');
    }
  } finally { fs.unlinkSync(temporary); }
}
export function storeSessionFile(sessionId:string,name:string,data:string,root=sessionFilesRoot,mutable=false){
  try{
    const bytes=Buffer.from(data,'base64'),id=createHash('sha256').update(name).update('\0').update(bytes).digest('hex');
    fs.mkdirSync(path.dirname(root),{recursive:true,mode:0o700});if(fs.lstatSync(path.dirname(root)).isSymbolicLink())throw Error('附件父目录不能是符号链接');directory(root);
    const scope=sessionFileDirectory(sessionId,root);directory(scope);const folder=path.join(scope,id);directory(folder);
    const extension=path.extname(name).toLowerCase(),safeExtension=/^\.[a-z0-9]{1,12}$/.test(extension)?extension:'.bin';
    const originalPath=path.join(folder,`original${safeExtension}`);immutable(originalPath,bytes,mutable);
    const extracted=documentText(name,bytes);let readPath=originalPath;
    if(extracted.text!==undefined){readPath=path.join(folder,'content.txt');immutable(readPath,Buffer.from(extracted.text),mutable);}
    for (const dir of [folder, scope, root, path.dirname(root)]) syncDirectory(dir);
    return {name,originalPath,readPath,note:extracted.note};
  }catch(error){if(error instanceof DomainError)throw error;throw new DomainError('REFERENCE_STORE_FAILED','无法安全保存或核验会话附件，请检查应用存储目录',500,true);}
}
export async function copySessionOriginals(sourceId: string, targetId: string, refs: ReadonlySet<string>, root = sessionFilesRoot) {
  if (!refs.size) return;
  const source = sessionFileDirectory(sourceId, root), target = sessionFileDirectory(targetId, root);
  let owned = false;
  try {
    fs.mkdirSync(target, { mode: 0o700 });
    owned = true;
    for (const ref of refs) {
      const file = await readableSessionFile(path.join(source, ref), source);
      const destination = path.join(target, ref);
      directory(path.dirname(destination));
      immutable(destination, await fs.promises.readFile(file));
      syncDirectory(path.dirname(destination));
    }
    syncDirectory(target);
    syncDirectory(root);
  } catch {
    if (owned) fs.rmSync(target, { recursive: true, force: true });
    throw new DomainError('REFERENCE_UNAVAILABLE', '无法复制派生分支所需的原图', 409, true);
  }
}
// Extend guest access only to the actual runtime session, never the shared root.
export function sessionAttachmentReadPolicy(check:CheckPath,sessionId:string,writable=false):CheckPath {
  const scope=sessionFileDirectory(sessionId);
  let writeDecision:ReturnType<typeof createPathDecision>|undefined;
  return async paths=>{
    const original=await check(paths);
    if(original.allowed||original.code==='PATH_INPUT_INVALID')return original;
    for(const target of paths){
      try{
        if(writable){
          if(fs.lstatSync(scope).isSymbolicLink()||fs.lstatSync(path.dirname(scope)).isSymbolicLink())throw Error('附件目录不允许符号链接');
          writeDecision??=createPathDecision({allowedRoots:[scope]},nodePathIdentity);
          const result=await (await writeDecision).decide([target]);
          if(!result.allowed)throw Error('附件路径不允许');
          // Older uploads were stored with mode 0400. Upgrade only the checked
          // regular file on explicit guest write; never follow a link.
          if(fs.existsSync(target)&&fs.statSync(target).isFile()){
            await readableSessionFile(target,scope);
            const fd=fs.openSync(target,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
            try{if((fs.fstatSync(fd).mode&0o777)!==0o600)fs.fchmodSync(fd,0o600);}finally{fs.closeSync(fd);}
          }
        }else await readableSessionFile(target,scope);
      }
      catch{const result=await check([target]);if(!result.allowed)return result;}
    }
    return {allowed:true};
  };
}
export async function readableSessionFile(target:string,scope:string){
  const absolute=path.resolve(target),relative=path.relative(scope,absolute);
  if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('附件不属于当前Pi会话');
  if((await fs.promises.lstat(path.dirname(scope))).isSymbolicLink())throw Error('附件根目录不能是符号链接');
  let current=scope;
  for(const segment of ['',...relative.split(path.sep)]){
    current=segment?path.join(current,segment):current;
    if((await fs.promises.lstat(current)).isSymbolicLink())throw Error('附件不允许通过符号链接读取');
  }
  const [actual,base]=await Promise.all([fs.promises.realpath(absolute),fs.promises.realpath(scope)]);
  if(!actual.startsWith(base+path.sep)||(await fs.promises.stat(actual)).isFile()===false)throw Error('附件路径无效');
  return actual;
}
