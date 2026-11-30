import path from 'node:path';
import { DomainError } from '@/domain/errors';
import { revealFile } from '@/infrastructure/projects/reveal-file.server';
import { readableSessionFile, sessionFileDirectory } from './session-files.server';
import { downloadProjectFileAt, previewProjectFileAt, resolveProjectReferenceAt } from '@/infrastructure/projects/project-files.server';

export async function openSessionFile(nativeId:string,locator:string){
  const scope=sessionFileDirectory(nativeId),target=path.resolve(scope,locator);
  await readSessionFile(nativeId,locator);
  return revealFile(await readableSessionFile(target,scope));
}
export async function readSessionFile(nativeId: string, locator: string) {
  const scope = sessionFileDirectory(nativeId), target = path.resolve(scope, locator), relative = path.relative(scope, target);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) || locator.includes('\0')) throw new DomainError('PATH_OUTSIDE_SESSION', '文件不属于当前会话目录', 403, true);
  try {
    await readableSessionFile(target, scope);
    resolveProjectReferenceAt(scope,relative);
    return {get preview(){return previewProjectFileAt(scope,relative);},get download(){return downloadProjectFileAt(scope,relative);}};
  } catch (error) {
    if (error instanceof DomainError) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new DomainError('NOT_FOUND', '会话文件不存在', 404, true);
    throw new DomainError('PATH_OUTSIDE_SESSION', '会话文件路径无效或包含符号链接', 403, true);
  }
}
