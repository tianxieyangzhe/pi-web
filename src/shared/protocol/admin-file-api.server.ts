import {withUserRequest} from '@/application/user-actor';
import {adminFileService} from '@/bootstrap/admin-files.server';
import {dataResponse,errorResponse} from './api';
import {fileDownloadResponse} from './file-download-response.server';

export async function adminFileApi(request:Request,action:'content'|'download'|'open'){
  try{return await withUserRequest(request,async()=>{
    const locator=new URL(request.url).searchParams.get('path');
    if(action==='download')return fileDownloadResponse(adminFileService.download(locator));
    return dataResponse(action==='open'?await adminFileService.open(locator):adminFileService.preview(locator));
  });}catch(error){return errorResponse(error);}
}
