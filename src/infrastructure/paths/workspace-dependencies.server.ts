import fs from 'node:fs/promises';
import path from 'node:path';
import { applicationConfigRoot } from '@/infrastructure/application-config-root';
import { isProjectPathForbidden } from '@/infrastructure/projects/project-file-policy';
import { PathDecisionSetupError } from '@/application/ports/path-decision';

const inside=(root:string,target:string)=>{const rel=path.relative(root,target);return rel===''||rel!=='..'&&!rel.startsWith(`..${path.sep}`)&&!path.isAbsolute(rel);};
export async function workspaceDependencyRoots(projects:string[]):Promise<string[]> {
  try {
    const members=await Promise.all(projects.map(root=>fs.realpath(root)));
    const app=await fs.realpath(applicationConfigRoot);
    const privateRoots=['.data','users','agents','node_modules'].map(name=>path.join(app,name));
    const result=new Set<string>();
    const aliases=await Promise.all(projects.map(async root=>({lexical:path.dirname(root),real:await fs.realpath(path.dirname(root))})));
    for(const parent of new Set(members.map(root=>path.dirname(root)))) {
      const entries=await fs.readdir(parent,{withFileTypes:true});
      for(const entry of entries) {
        if(!entry.isDirectory()||entry.isSymbolicLink()||isProjectPathForbidden(entry.name))continue;
        const candidate=path.join(parent,entry.name);
        if(inside(candidate,app)||privateRoots.some(root=>inside(root,candidate)||inside(candidate,root)))continue;
        // Recheck after enumeration, without accepting a directory replaced by a link.
        if((await fs.lstat(candidate)).isSymbolicLink()||await fs.realpath(candidate)!==candidate)throw Error('依赖目录身份变化');
        if(!members.includes(candidate)){
          result.add(candidate);
          for(const alias of aliases)if(alias.real===parent)result.add(path.join(alias.lexical,entry.name));
        }
      }
    }
    return [...result].sort();
  } catch {throw new PathDecisionSetupError('无法枚举或核验工作区同级依赖目录');}
}
