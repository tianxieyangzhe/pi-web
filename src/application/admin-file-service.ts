import {assertAdminActor} from './user-actor';
import {DomainError} from '@/domain/errors';
import type {FileDownload,FilePreview} from '@/domain/file-preview';

type Files={preview:(locator:string)=>FilePreview;download:(locator:string)=>FileDownload;open:(locator:string)=>Promise<{opened:true}>};
export function createAdminFileService(files:Files){
  function locator(value:string|null){
    assertAdminActor();
    if(!value||value.includes('\0'))throw new DomainError('INVALID_PATH','请选择本地文件的绝对路径',400,true);
    return value;
  }
  return {
    preview:(value:string|null)=>files.preview(locator(value)),
    download:(value:string|null)=>files.download(locator(value)),
    open:(value:string|null)=>files.open(locator(value)),
  };
}
