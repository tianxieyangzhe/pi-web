import fs from 'node:fs';
import path from 'node:path';
import {DomainError} from '@/domain/errors';
import {isSensitiveFilePath} from './project-file-policy';
import {previewProjectFileAt,downloadProjectFileAt,resolveProjectReferenceAt} from './project-files.server';
import {revealFile} from '@/infrastructure/projects/reveal-file.server';

function resolve(locator:string){
  if(!path.isAbsolute(locator)||locator.includes('\0'))throw new DomainError('INVALID_PATH','请选择本地文件的绝对路径',400,true);
  const requested=path.resolve(locator);
  if(isSensitiveFilePath(requested))throw new DomainError('FILE_FORBIDDEN','此文件或目录不可读取',403,true);
  let actual:string;
  try{actual=fs.realpathSync(requested);}catch(error){
    if(['ENOENT','ENOTDIR'].includes((error as NodeJS.ErrnoException).code??''))throw new DomainError('NOT_FOUND','文件不存在',404,true);
    throw new DomainError('FILE_READ_FAILED','无法读取文件',500,true);
  }
  if(isSensitiveFilePath(actual))throw new DomainError('FILE_FORBIDDEN','此文件或目录不可读取',403,true);
  if(!fs.statSync(actual).isFile())throw new DomainError('INVALID_FILE','只能读取普通文件',400,true);
  return {root:path.dirname(actual),relative:path.basename(actual)};
}
export const adminFiles={
  preview(locator:string){const {root,relative}=resolve(locator);return previewProjectFileAt(root,relative);},
  download(locator:string){const {root,relative}=resolve(locator);return downloadProjectFileAt(root,relative);},
  open(locator:string){const {root,relative}=resolve(locator);return revealFile(resolveProjectReferenceAt(root,relative).absolutePath);},
};
