import fs from "node:fs/promises";
import path from "node:path";
import { DomainError } from "@/domain/errors";
import type { WorkspaceDirectories } from "@/application/ports/workspace";
export const workspaceDirectories: WorkspaceDirectories = {
  async normalize(value) {
    if (!path.isAbsolute(value) || value.includes('\0')) throw new DomainError('INVALID_INPUT','请选择绝对目录',400,true);
    try { const root = await fs.realpath(value); if (!(await fs.stat(root)).isDirectory()) throw new Error('not directory'); await fs.access(root,fs.constants.R_OK); return root; }
    catch { throw new DomainError('DIRECTORY_UNAVAILABLE','目录不存在或不可访问',422,true); }
  },
  async create(parent,name) {
    const root=await this.normalize(parent);
    if(root!==parent)throw new DomainError('DIRECTORY_UNAVAILABLE','父目录已变化，请重新跳转后再创建',422,true);
    const target=path.join(root,name);
    if(path.dirname(target)!==root||path.basename(target)!==name)throw new DomainError('INVALID_INPUT','目录名无效',400,true);
    try {
      await fs.mkdir(target,{recursive:false});
      return {path:target};
    } catch(error) {
      switch((error as NodeJS.ErrnoException).code){
        case 'EEXIST':throw new DomainError('DIRECTORY_EXISTS','已存在同名文件或目录，请更换名称',409,true);
        case 'EACCES':case 'EPERM':case 'EROFS':throw new DomainError('DIRECTORY_FORBIDDEN','没有权限在此处创建目录',403,true);
        case 'ENAMETOOLONG':case 'EINVAL':throw new DomainError('INVALID_INPUT','目录名无效或过长',400,true);
        default:throw new DomainError('DIRECTORY_UNAVAILABLE','无法创建目录，请检查父目录及磁盘空间',422,true);
      }
    }
  },
  async list(value) {
    const root = await this.normalize(value || process.cwd());
    const entries = await fs.readdir(root,{withFileTypes:true});
    const directories = [];
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const target = path.join(root,entry.name);
      try { if ((await fs.stat(target)).isDirectory()) directories.push({name:entry.name,path:target}); } catch { /* Broken or inaccessible child; the parent remains browsable. */ }
    }
    if (directories.length > 2000) throw new DomainError('PAYLOAD_TOO_LARGE','子目录过多，请选择更具体的目录',413,true);
    return {path:root,parent:path.dirname(root) === root ? null : path.dirname(root),directories:directories.sort((a,b)=>a.name.localeCompare(b.name))};
  },
};
