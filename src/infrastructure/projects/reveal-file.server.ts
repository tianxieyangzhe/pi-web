import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { DomainError } from '@/domain/errors';

/** Arguments are passed directly to the file manager; file paths never enter a shell. */
export async function revealFile(target: string): Promise<{opened:true}> {
  let command:string,args:string[];
  if(process.platform==='darwin'){command='open';args=['-R',target];}
  else if(process.platform==='win32'){command='explorer.exe';args=['/select,'+target];}
  else if(process.platform==='linux'){
    if(!process.env.DISPLAY&&!process.env.WAYLAND_DISPLAY)throw new DomainError('FILE_OPEN_FAILED','后端所在机器没有可用的桌面，请下载文件查看',503,true);
    command='dbus-send';args=['--session','--print-reply','--dest=org.freedesktop.FileManager1','/org/freedesktop/FileManager1','org.freedesktop.FileManager1.ShowItems','array:string:'+pathToFileURL(target).href,'string:'];
  }else throw new DomainError('FILE_OPEN_UNSUPPORTED','当前系统不支持打开文件管理器',501,true);
  await new Promise<void>((resolve,reject)=>{
    const child=spawn(command,args,{shell:false,stdio:'ignore',windowsHide:true});
    const timer=setTimeout(()=>{child.kill();reject(new DomainError('FILE_OPEN_FAILED','打开文件管理器超时，请检查后端桌面环境',503,true));},10_000);
    child.once('error',()=>{clearTimeout(timer);reject(new DomainError('FILE_OPEN_FAILED','无法打开后端所在机器的文件管理器',503,true));});
    child.once('exit',code=>{clearTimeout(timer);if(code===0||process.platform==='win32'&&code===1)resolve();else reject(new DomainError('FILE_OPEN_FAILED','无法打开后端所在机器的文件管理器',503,true));});
  });
  return {opened:true};
}
