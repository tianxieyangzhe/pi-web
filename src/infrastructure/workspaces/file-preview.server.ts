import fs from 'node:fs/promises';
import path from 'node:path';
import { DomainError } from '@/domain/errors';
import { revealFile } from '@/infrastructure/projects/reveal-file.server';
import type { WorkspaceProject } from '@/domain/workspace';
import { workspaceReferenceTarget } from './reference-path.server';
import { downloadProjectFileAt, previewProjectFileAt, projectLinkTargetAt, resolveProjectReferenceAt } from '@/infrastructure/projects/project-files.server';

async function fileRoot(projects:WorkspaceProject[],projectId:string,relative:string){
  try{
    const {project}=await workspaceReferenceTarget(projects,projectId,relative);
    if(await fs.realpath(project.rootPath)!==path.resolve(project.rootPath))throw new DomainError('PATH_OUTSIDE_WORKSPACE','项目根目录身份已变化',403,true);
    return project.rootPath;
  }catch(error){
    if(error instanceof DomainError){
      if(error.code==='PATH_OUTSIDE_PROJECT')throw new DomainError('PATH_OUTSIDE_WORKSPACE','路径越出工作区项目范围',403,true);
      throw error;
    }
    throw new DomainError('NOT_FOUND','文件不存在或无法读取',404,true);
  }
}
export async function downloadWorkspaceFile(projects:WorkspaceProject[],projectId:string,relative:string){
  const root=await fileRoot(projects,projectId,relative);
  const download=downloadProjectFileAt(root,relative);
  try{
    if(await fs.realpath(root)!==path.resolve(root))throw new DomainError('PATH_OUTSIDE_WORKSPACE','项目根目录身份已变化',403,true);
    return download;
  }catch(error){if('stream' in download)await download.stream.cancel();throw error;}
}
export async function readWorkspaceFile(projects:WorkspaceProject[],projectId:string,relative:string,link=false){
  const root=await fileRoot(projects,projectId,relative);
  return link ? projectLinkTargetAt(root,relative) : previewProjectFileAt(root,relative);
}
export async function openWorkspaceFile(projects:WorkspaceProject[],projectId:string,relative:string){
  const root=await fileRoot(projects,projectId,relative);
  return revealFile(resolveProjectReferenceAt(root,relative).absolutePath);
}
