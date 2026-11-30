import { useState, type ReactNode } from 'react';
import { downloadFile, readFileBlob } from '../../api/file-download';
import { userFilesApi, userFilesBase } from '../../api/user-files-client';
import { useIdentity } from '../../auth/login-gate';
import { Button } from '../../components/button';
import type { FilePreview } from '../../domain/models';
import { FileBrowser, FilePreviewPane } from './file-browser';

export function FileInspectionScope({ children }: { children: ReactNode }) {
  const identity = useIdentity();
  const guest = identity?.guestMode && identity.user && identity.user.name !== 'admin';
  const [personal, setPersonal] = useState(true);

  if (!guest) return children;
  return <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    <div role="group" aria-label="文件范围" className="flex shrink-0 gap-2 border-b border-slate-200 px-4 py-2">
      <Button type="button" variant={personal ? 'primary' : 'ghost'} aria-pressed={personal} onClick={() => setPersonal(true)}>我的文件</Button>
      <Button type="button" variant={personal ? 'ghost' : 'primary'} aria-pressed={!personal} onClick={() => setPersonal(false)}>项目文件</Button>
    </div>
    <div className="min-h-0 flex-1 [&>*]:h-full">{personal ? <PersonalFiles /> : children}</div>
  </div>;
}

function PersonalFiles() {
  const [preview, setPreview] = useState<FilePreview | null>(null);
  const downloadUrl = preview && `${userFilesBase}/download?path=${encodeURIComponent(preview.path)}`;
  return <div className="flex h-full min-h-0 min-w-0">
    <div className={preview ? 'hidden w-[280px] min-w-0 shrink-0 overflow-hidden border-r border-slate-200 md:block' : 'w-full'}>
      <FileBrowser personal projectId="" projectName="我的文件" rootPath="" fileApi={userFilesApi} onOpenFile={setPreview}
        onDeleteSettled={path => setPreview(current => current && (current.path === path || current.path.startsWith(`${path}/`)) ? null : current)}/>
    </div>
    {preview && downloadUrl && <div className="min-w-0 flex-1">
      <FilePreviewPane onBack={()=>setPreview(null)} fileBase={userFilesBase} personal projectName="我的文件" rootPath="" preview={preview}
        onClose={() => setPreview(null)} onDownload={() => downloadFile(downloadUrl, preview.path)} loadPdf={signal => readFileBlob(downloadUrl, signal)}/>
    </div>}
  </div>;
}
