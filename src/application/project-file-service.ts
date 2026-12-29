import { DomainError } from '@/domain/errors';
import type { FileDownload, FileLinkTarget, FilePreview } from '@/domain/file-preview';

type ProjectFiles = {
  link(projectId: string, relative: string): FileLinkTarget;
  read(projectId: string, relative: string): FilePreview;
  download(projectId: string, relative: string): FileDownload;
  open?(projectId:string,relative:string):Promise<{opened:true}>;
};
function requiredPath(relative: string | null) {
  if (!relative) throw new DomainError('INVALID_PATH', '缺少文件相对路径', 400, true);
  return relative;
}
export function createProjectFileService(files: ProjectFiles) {
  return {
    open:(projectId:string,relative:string|null)=>{if(!files.open)throw new DomainError('SERVICE_RESTART_REQUIRED','请重新加载文件服务',503,true);return files.open(projectId,requiredPath(relative));},
    link(projectId:string,relative:string|null){
      if(relative===null)throw new DomainError('INVALID_PATH','缺少目标相对路径',400,true);
      return files.link(projectId,relative);
    },
    read: (projectId: string, relative: string | null) => files.read(projectId, requiredPath(relative)),
    download: (projectId: string, relative: string | null) => files.download(projectId, requiredPath(relative)),
  };
}
