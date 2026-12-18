import {ImageWorkbench} from './images/image-workbench';
import {useIdentity} from '../auth/login-gate';
import {UserManagement} from './users/user-management';
import { ModelSettingsPage } from './model-settings-page';
import {subscribeApplicationResource} from '../api/application-events';
import {Button} from '../components/button';
import {HoverHints} from '../components/hover-hints';
import { ErrorToast } from './conversation/error-toast';
import { useNavigationActivity } from './sidebar/use-navigation-activity';
import { InspectionControls, InspectionControlsRef } from './inspector/inspection-controls';
import { PanelLeftClose, PanelLeftOpen, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RoleDirectory } from './roles/role-directory';
import { RoleEditor, type RoleTarget } from './roles/role-editor';
import type { FilePreview, Project } from '../domain/models';
import type { WorkspaceRecord, WorkspaceSessionDTO } from '../../src/domain/workspace';
import { FileBrowser, FilePreviewPane } from './files/file-browser';
import { ProjectSessionCreateDialog } from './sidebar/project-session-create-dialog';
import { ProjectSessionView } from './conversation/project-session/project-session-view';
import { ProjectSettingsView } from './sidebar/project-settings-view';
import { ProjectNavigation } from './sidebar/project-navigation';
import {locateSessionEntry} from './inspector/session-inspection';
import { ContextPanel } from './inspector/context-panel';
import { useWorkspaceState } from './use-workspace-state';
import { useProjectSession } from './conversation/project-session/use-project-session';
import { useProjectSessionNavigation } from './sidebar/use-project-session-navigation';
import { selectedProjectId, type WorkspaceSelection } from './sidebar/workspace-selection';
import { api } from '../api/client';
import { resolveFileLink } from './conversation/file-link';
import { LocalImageLoader } from './conversation/ai-elements/response-image';
import { downloadFile, readFileBlob } from '../api/file-download';
import { userFilesApi, userFilesBase } from '../api/user-files-client';
import { workspaceApi } from '../api/workspace-client';
import { WorkspaceCreateView } from './workspaces/workspace-create-view';
import { WorkspaceNavigation } from './workspaces/workspace-navigation';
import { WorkspaceSessionView } from './workspaces/workspace-session-view';
import { AuxiliaryDialog } from './auxiliary-dialog';
import type { ConversationController } from './conversation/session-conversation-view';
type ResourceKind='project'|'agent'|'mcp';
export function Workspace() {
  const [inspectionControls, setInspectionControls] = useState<HTMLDivElement | null>(null);
  const state=useWorkspaceState();
  const identity=useIdentity();
  const [usersOpen,setUsersOpen]=useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [imagesOpen,setImagesOpen]=useState(false);
  const [imageWorkbenchKey,setImageWorkbenchKey]=useState(0);
  const [selection,setSelection]=useState<WorkspaceSelection|null>(null);
  const defaultSelectionSettled=useRef(false);
  const recentPreparation=useRef<Promise<Project>|null>(null);
  const recent=state.projects.find(item=>item.isRecent);
  async function ensureRecent(){
    if(recent)return recent;
    if(identity?.user?.name!=='admin')throw new Error('请联系管理员分配日常项目');
    if(!recentPreparation.current)recentPreparation.current=(async()=>{
      const response=await fetch('/api/recent-project',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
      const payload=await response.json();if(!response.ok)throw new Error(payload.error?.message??'无法准备最近会话');
      await state.reload();return payload.data as Project;
    })().finally(()=>{recentPreparation.current=null;});
    return recentPreparation.current;
  }
  useEffect(()=>{
    if(defaultSelectionSettled.current||state.loading||state.error||selection)return;
    let active=true;
    if(recent){defaultSelectionSettled.current=true;setSelection({kind:'project',projectId:recent.id});}
    else if(identity?.user?.name==='admin')void ensureRecent().then(value=>{if(active&&!defaultSelectionSettled.current&&!selectionRef.current){defaultSelectionSettled.current=true;setSelection({kind:'project',projectId:value.id});}}).catch(cause=>{if(active)state.setError(cause instanceof Error?cause.message:'无法准备最近会话');});
    return()=>{active=false;};
  },[state.loading,state.error,recent?.id,selection,identity?.user?.name]);
  const [scrollRevision,setScrollRevision]=useState(0);
  const selectionRef=useRef(selection);selectionRef.current=selection;
  const deleting=useRef(false),sessionLoadVersions=useRef(new Map<string,number>());
  const [deletingSessionId,setDeletingSessionId]=useState<string|null>(null);
  const [rolesOpen,setRolesOpen]=useState(false),[roleTarget,setRoleTarget]=useState<RoleTarget|null>(null);
  const [projectEditor,setProjectEditor]=useState<Project|null>(null);
  const [resourceKind,setResourceKind]=useState<ResourceKind|null>(null),[resourceId,setResourceId]=useState<string|null>(null);
  const [panelOpen,setPanelOpen]=useState(false),[panelView,setPanelView]=useState<'files'|'changes'|'check'>('check'),[collapsed,setCollapsed]=useState(false);
  const [filePreview,setFilePreview]=useState<FilePreview|null>(null),[createProjectSessionOpen,setCreateProjectSessionOpen]=useState(false),[creatingProjectId,setCreatingProjectId]=useState<string|null>(null);
  const previewRequest=useRef(0);
  const [previewBrowsing,setPreviewBrowsing]=useState(false);
  const [inspectionEntryId,setInspectionEntryId]=useState<string|null>(null),[workspaceInspectionOpen,setWorkspaceInspectionOpen]=useState(false),[workspaceFilesOpen,setWorkspaceFilesOpen]=useState(false),[workspaceChangesOpen,setWorkspaceChangesOpen]=useState(false);
  const [previewLocation,setPreviewLocation]=useState<{fileBase:string;name:string;rootPath:string;line?:number;personal:boolean;projectId?:string}|null>(null);
  const creating=useRef(false),editorVersion=useRef(0);
  const settingsVersion=editorVersion.current;
  const [projectsExpanded, setProjectsExpanded] = useState(true);
  const [workspacesExpanded, setWorkspacesExpanded] = useState(true);
  const [expandedWorkspaceIds, setExpandedWorkspaceIds] = useState<Set<string>>(() => new Set());
  function toggleWorkspace(id: string) {
    setExpandedWorkspaceIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const navigation=useProjectSessionNavigation(undefined, projectsExpanded);
  const [workspaces,setWorkspaces]=useState<WorkspaceRecord[]>([]),[workspaceSessions,setWorkspaceSessions]=useState<Record<string,WorkspaceSessionDTO[]>>({}),[workspaceError,setWorkspaceError]=useState('');
  const [workspaceEditor,setWorkspaceEditor]=useState<WorkspaceRecord|'new'|null>(null),[newSessionWorkspace,setNewSessionWorkspace]=useState<WorkspaceRecord|null>(null),[defaultProject,setDefaultProject]=useState(''),[creatingWorkspaceSession,setCreatingWorkspaceSession]=useState(false),[sessionError,setSessionError]=useState('');
  const activity=useNavigationActivity(state.projects.map(item=>item.id),workspaces.map(item=>item.id));
  useEffect(()=>{if(!recent)return;return subscribeApplicationResource<import('../domain/models').Session[]>(`/api/projects/${recent.id}/sessions`,value=>navigation.updateProjectSessions(recent.id,value),message=>state.setError(message));},[recent?.id,navigation.updateProjectSessions]);
  const loadWorkspaces=useCallback(async()=>{try{setWorkspaces(await workspaceApi.list());setWorkspaceError('');}catch(cause){setWorkspaceError(cause instanceof Error?cause.message:'无法加载工作区');}},[]);
  const loadSessions=useCallback(async(id:string)=>{const version=(sessionLoadVersions.current.get(id)??0)+1;sessionLoadVersions.current.set(id,version);const sessions=await workspaceApi.sessions(id);if(sessionLoadVersions.current.get(id)===version)setWorkspaceSessions(current=>({...current,[id]:sessions}));},[]);
  useEffect(()=>{setWorkspaces(state.workspaces);},[state.workspaces]);
  const workspace=selection?.kind==='workspace'?workspaces.find(item=>item.id===selection.workspaceId):undefined;
  const selectedWorkspaceId=workspace?.id;
  const updateWorkspaceSessions = useCallback((id: string, sessions: WorkspaceSessionDTO[]) => {
    sessionLoadVersions.current.set(id, (sessionLoadVersions.current.get(id) ?? 0) + 1);
    setWorkspaceSessions(current => current[id] === sessions ? current : { ...current, [id]: sessions });
  }, []);
  const project=state.projects.find(item=>item.id===selectedProjectId(selection))??null;
  const projectSession=useProjectSession(project,selection?.kind==='project'?selection.sessionId:undefined);
  useEffect(()=>{if(project&&projectSession.loadedProjectId===project.id)navigation.updateProjectSessions(project.id,projectSession.sessions);},[project,projectSession.loadedProjectId,projectSession.sessions,navigation.updateProjectSessions]);
  const selectedWorkspaceSessions=selectedWorkspaceId?workspaceSessions[selectedWorkspaceId]:undefined;
  const workspaceSession=selectedWorkspaceSessions?.find(item=>item.id===selection?.sessionId);
  useEffect(()=>{closeAuxiliary();setInspectionEntryId(null);},[project?.id,projectSession.sessionId,workspaceSession?.id]);
  function closeAuxiliary(){previewRequest.current++;setPreviewLocation(null);setPanelOpen(false);setWorkspaceInspectionOpen(false);setWorkspaceFilesOpen(false);setWorkspaceChangesOpen(false);setFilePreview(null);}
  function closeDisplays(){defaultSelectionSettled.current=true;setSettingsOpen(false);setUsersOpen(false);setImagesOpen(false);editorVersion.current++;closeAuxiliary();setResourceKind(null);setResourceId(null);setProjectEditor(null);setCreateProjectSessionOpen(false);setRolesOpen(false);setRoleTarget(null);setWorkspaceEditor(null);setNewSessionWorkspace(null);}
  function select(next:WorkspaceSelection,afterDeletion=false){if(deleting.current&&!afterDeletion)return;closeDisplays();setInspectionEntryId(null);if(next.sessionId)setScrollRevision(value=>value+1);setSelection(next);}
  function openResource(kind:ResourceKind,id?:string){closeDisplays();if(kind==='agent'){setRolesOpen(true);return;}setResourceKind(kind);setResourceId(id??null);if(kind==='project')setProjectEditor(state.projects.find(item=>item.id===id)??null);if(kind==='mcp')setPanelOpen(true);}
  async function createProjectSession(target:string|(()=>Promise<string>),body:Record<string,unknown>={}){if(creating.current)return;creating.current=true;setCreatingProjectId(typeof target==='string'?target:'recent');try{const id=typeof target==='string'?target:await target();setCreatingProjectId(id);const session=await navigation.createProjectSession(id,body);if(typeof target==='string')setProjectsExpanded(true);select({kind:'project',projectId:id,sessionId:session.id});}catch(cause){state.setError(cause instanceof Error?cause.message:'无法创建会话');}finally{creating.current=false;setCreatingProjectId(null);}}
  function openWorkspaceSession(value:WorkspaceRecord){closeDisplays();setNewSessionWorkspace(value);setDefaultProject(value.defaultProjectId);setSessionError('');}
  async function createWorkspaceSession(){if(!newSessionWorkspace||creatingWorkspaceSession)return;setCreatingWorkspaceSession(true);try{const value=await workspaceApi.createSession(newSessionWorkspace.id,defaultProject);await loadSessions(newSessionWorkspace.id);
    setWorkspacesExpanded(true);
    setExpandedWorkspaceIds(current => new Set(current).add(newSessionWorkspace.id));
    select({kind:'workspace',workspaceId:newSessionWorkspace.id,sessionId:value.id});}catch(cause){setSessionError(cause instanceof Error?cause.message:'无法创建会话');}finally{setCreatingWorkspaceSession(false);}}
  const workspaceId = workspace?.id;
  const workspaceProjects = workspace?.projects;
  const activeSessionId = workspaceSession?.id ?? projectSession.sessionId;
  const defaultProjectId = workspaceSession?.defaultProjectId ?? project?.id ?? '';
  const guest = !!(identity?.guestMode && identity.user && identity.user.name !== 'admin');
  const locateFileLink = useCallback(async (href: string) => {
      const projects=workspaceProjects??(project?[project]:[]);
      const target=resolveFileLink(href,projects,defaultProjectId);
      const owner=projects.find(item=>item.id===target.projectId)!;
      const sessionFile = target.source === 'session';
      const personalTarget = guest && sessionFile ? await userFilesApi.resolve(target.path) : null;
      if (personalTarget?.type === 'directory') throw new Error('请在文件检查的“我的文件”中打开此目录');
      const hostFile = !guest && sessionFile;
      if (sessionFile && !hostFile && !personalTarget && !activeSessionId) throw new Error('请先选择文件所属会话');
      const fileBase = hostFile ? '/api/files' : personalTarget ? userFilesBase : sessionFile
        ? (workspaceId ? `/api/workspaces/${workspaceId}/sessions/${activeSessionId}/files` : `/api/projects/${owner.id}/sessions/${activeSessionId}/files`)
        : (workspaceId ? `/api/workspaces/${workspaceId}/projects/${owner.id}/files` : `/api/projects/${owner.id}/files`);
      return {
        path: personalTarget?.path ?? target.path,
        fileBase, name: hostFile ? '本地文件' : personalTarget ? '我的文件' : sessionFile ? '会话文件' : owner.name,
        rootPath: sessionFile ? '' : owner.rootPath, line: target.line, personal: !!personalTarget, projectId: sessionFile ? undefined : owner.id,
      };
  }, [activeSessionId, defaultProjectId, guest, project, workspaceId, workspaceProjects]);
  const readLinkPreview = useCallback(async (href: string, signal?: AbortSignal) => {
    const { path, ...location } = await locateFileLink(href);
    const query = `?path=${encodeURIComponent(path)}`;
    const response = await fetch(`${location.fileBase}/content${query}`, { cache: 'no-store', signal });
    const body = await response.json();
    if (!response.ok) {
      const message=body.error?.message??'无法预览文件';
      if(response.status===401)throw new Error(message);
      return {location,query,preview:{path,content:'',size:null,format:'binary',notice:message} as FilePreview};
    }
    const preview = body.data as FilePreview;
    return { location, query, preview: location.fileBase === '/api/files' ? {...preview,path} : preview };
  }, [locateFileLink]);
  const loadLocalImage = useCallback(async (href: string, signal: AbortSignal) => {
    const { location, query, preview } = await readLinkPreview(href, signal);
    if (preview.format !== 'image') throw new Error('此文件不支持图片预览');
    const response = await fetch(`${location.fileBase}/download${query}`, { cache: 'no-store', signal });
    if (!response.ok) throw new Error('无法读取图片');
    return response.blob();
  }, [readLinkPreview]);
  async function openFileLink(href:string) {
    const version=++previewRequest.current;
    try {
      const { location, preview } = await readLinkPreview(href);
      if (version !== previewRequest.current) return;
      setPreviewLocation(location);
      setPreviewBrowsing(false);setFilePreview(preview);
      setPanelOpen(false);setWorkspaceInspectionOpen(false);setWorkspaceFilesOpen(false);setWorkspaceChangesOpen(false);setResourceKind(null);
    }catch(cause){if(version===previewRequest.current)state.setError(cause instanceof Error?cause.message:'无法预览文件');}
  }
  async function deleteSession(kind:'project'|'workspace',ownerId:string,id:string,label:string) {
    if(deleting.current||!window.confirm(`删除会话“${label}”？会话将移除，磁盘上的 Pi 历史和项目文件会保留。`))return;
    deleting.current=true;setDeletingSessionId(id);closeDisplays();
    try {
      if(kind==='workspace'){
        await workspaceApi.deleteSession(ownerId,id);
        sessionLoadVersions.current.set(ownerId,(sessionLoadVersions.current.get(ownerId)??0)+1);
        setWorkspaceSessions(current=>({...current,[ownerId]:(current[ownerId]??[]).filter(item=>item.id!==id)}));
      }else{
        await api.deleteSession(ownerId,id);navigation.removeSession(ownerId,id);
        if(selectionRef.current?.kind==='project'&&selectionRef.current.projectId===ownerId)projectSession.removeDeletedSession(id);
      }
      const current=selectionRef.current;
      if(current?.sessionId===id&&current.kind===kind)select(kind==='workspace'?{kind:'workspace',workspaceId:ownerId}:{kind:'project',projectId:ownerId},true);
    }catch(cause){state.setError(cause instanceof Error?cause.message:'无法删除会话');}
    finally{deleting.current=false;setDeletingSessionId(null);}
  }
  const refreshWorkspaceSession=useCallback(async()=>{if(workspace)await loadSessions(workspace.id);},[workspace,loadSessions]);
  const previewFileApi=useMemo(()=>{
    if(!previewLocation)return undefined;
    if(previewLocation.personal)return userFilesApi;
    if(!previewLocation.projectId)return undefined;
    const base=previewLocation.fileBase;
    return {list:(path:string)=>api.listFileScope(base,path),read:(path:string)=>api.readFileScope(base,path)};
  },[previewLocation?.fileBase,previewLocation?.projectId,previewLocation?.personal]);
  function renderLinkPreview(session:Pick<ConversationController,'ready'|'running'|'compacting'|'stopping'|'leaseId'|'contextFiles'|'addContextFiles'|'operationPending'>){
    if(!filePreview||!previewLocation)return null;
    const preview=filePreview,location=previewLocation,projectId=location.projectId;
    const close=()=>{previewRequest.current++;setFilePreview(null);setPreviewLocation(null);};
    const directory=preview.path.replace(/\\/g,'/').split('/').slice(0,-1).join('/');
    const showDirectory=(previewBrowsing||preview.format==='binary')&&!!previewFileApi;
    return <AuxiliaryDialog resizable title="文件" onClose={close}><div className="flex h-full min-h-0 flex-col md:flex-row">{showDirectory&&<div className={previewBrowsing?"min-h-0 w-full flex-1 overflow-hidden":"h-1/3 min-h-24 overflow-auto border-b border-slate-200 md:h-full md:w-[280px] md:min-w-0 md:shrink-0 md:border-r md:border-b-0"}><FileBrowser key={`${location.fileBase}:${directory}`} initialPath={directory} selectedPath={preview.path} projectId={projectId??''} projectName={location.name} rootPath={location.rootPath} personal={location.personal} fileApi={previewFileApi} onOpenFile={next=>{setPreviewBrowsing(false);setFilePreview(next);setPreviewLocation({...location,line:undefined});}}/></div>}{!previewBrowsing&&<div className="min-h-0 min-w-0 flex-1"><FilePreviewPane onBack={previewFileApi?()=>setPreviewBrowsing(true):undefined} onPreviewUnavailable={message=>setFilePreview(current=>current===preview?{...preview,format:'binary',notice:message}:current)} key={`${location.fileBase}:${preview.path}`} fileBase={location.fileBase} personal={location.personal} onSetReference={projectId?()=>session.addContextFiles([{projectId,path:preview.path}]):undefined} referenceDisabled={session.operationPending||!session.ready||session.running||session.compacting||session.stopping||!session.leaseId} referenced={session.contextFiles.some(file=>file.projectId===projectId&&file.path===preview.path)} loadPdf={signal=>readFileBlob(`${location.fileBase}/download?path=${encodeURIComponent(preview.path)}`,signal)} onDownload={()=>downloadFile(`${location.fileBase}/download?path=${encodeURIComponent(preview.path)}`,preview.path)} projectName={location.name} rootPath={location.rootPath} line={location.line} preview={preview} onClose={close}/></div>}</div></AuxiliaryDialog>;
  }
  const blockDuringDeletion=(event:import('react').SyntheticEvent)=>{if(deleting.current){event.preventDefault();event.stopPropagation();}};
  return <><HoverHints/><div inert={deletingSessionId!==null} aria-busy={deletingSessionId!==null} onClickCapture={blockDuringDeletion} onKeyDownCapture={blockDuringDeletion} onSubmitCapture={blockDuringDeletion} className={`app-shell${collapsed?' app-shell--project-nav-collapsed':''}${roleTarget||rolesOpen||usersOpen?' app-shell--agent-editor':''}`}>
    <div className="contents" onClickCapture={closeAuxiliary}><ProjectNavigation
      projectsExpanded={projectsExpanded} onToggleProjects={() => setProjectsExpanded(value => !value)}
      settingsSelected={settingsOpen} onSettings={identity?.user?.name === 'admin' ? () => {closeDisplays();setSettingsOpen(true);} : undefined} usersSelected={usersOpen} onUsers={identity?.permissions.canManageUsers?()=>{closeDisplays();setUsersOpen(true);}:undefined} onImages={()=>{closeDisplays();setSelection(null);setImageWorkbenchKey(key=>key+1);setImagesOpen(true);}} activity={activity} deletingSessionId={deletingSessionId} onDeleteSession={(ownerId,id,label)=>void deleteSession('project',ownerId,id,label)} projects={state.projects} selection={selection} navigation={navigation} creatingSessionProjectId={creatingProjectId} onNewProject={()=>openResource('project')} onNewSession={()=>{closeDisplays();void createProjectSession(async()=>(await ensureRecent()).id);}} onNewScopedSession={()=>{closeDisplays();setCreateProjectSessionOpen(true);}} workspaceNavigation={<WorkspaceNavigation activity={activity} deletingSessionId={deletingSessionId} onDeleteSession={(ownerId,session)=>void deleteSession('workspace',ownerId,session.id,session.purpose.trim()||'新会话')} workspaces={workspaces} sessions={workspaceSessions} selectedWorkspaceId={selection?.kind==='workspace'?selection.workspaceId:undefined} selectedSessionId={selection?.kind==='workspace'?selection.sessionId:undefined} error={workspaceError} onRetry={()=>void loadWorkspaces()} onCreate={()=>{closeDisplays();setWorkspaceEditor('new');}} expanded={workspacesExpanded}
      onToggle={() => setWorkspacesExpanded(value => !value)} expandedIds={expandedWorkspaceIds}
      onToggleWorkspace={toggleWorkspace} onSessions={updateWorkspaceSessions} onRetrySessions={loadSessions}
      onSession={(id,session)=>select({kind:'workspace',workspaceId:id,sessionId:session.id})} onNewSession={openWorkspaceSession} onEdit={value=>{closeDisplays();setWorkspaceEditor(value);}}/>} onCreateSession={id=>void createProjectSession(id)} onSessionSelect={(projectId,sessionId)=>select({kind:'project',projectId,sessionId})} onEditProject={id=>openResource('project',id)} onOpenResource={kind=>openResource(kind)}/></div>
    {usersOpen&&identity?.permissions.canManageUsers&&<UserManagement projects={state.projects} workspaces={workspaces}/>}
    {roleTarget&&<RoleEditor key={roleTarget.resource?.id??'new'} target={roleTarget} projects={state.projects} workspaces={workspaces} onClose={()=>{setRoleTarget(null);setRolesOpen(true);}} onSaved={async()=>{await state.reload();setRoleTarget(null);setRolesOpen(true);}}/>}
    <InspectionControlsRef.Provider value={setInspectionControls}>
    <InspectionControls.Provider value={inspectionControls}>
    <section className="main-column"><div className="main-toolbar"><div className="main-toolbar__leading"><Button variant="ghost" size="icon" className="project-nav-toggle" type="button" aria-label={collapsed?'展开项目导航':'收起项目导航'} aria-controls="project-navigation" aria-expanded={!collapsed} onClick={()=>{closeAuxiliary();setCollapsed(value=>!value);}}>{collapsed?<PanelLeftOpen size={16}/>:<PanelLeftClose size={16}/>}</Button><span>{settingsOpen?'设置':imagesOpen?'图片':resourceKind==='project'?(projectEditor?.name??'新建项目'):workspaceEditor?(workspaceEditor==='new'?'新建工作区':workspaceEditor.name):workspace?.name??project?.name??'工作台'}</span></div>{project&&projectSession.sessionId&&!settingsOpen&&!workspaceEditor&&resourceKind!=='project'&&<div className="main-toolbar__actions"><nav className="main-toolbar__panel-switcher" aria-label="会话辅助工具">{(['changes','files','check'] as const).map(view=><Button key={view} variant="primary" type="button" aria-pressed={panelOpen&&panelView===view} disabled={view!=='files'&&!projectSession.sessionId} onClick={()=>{previewRequest.current++;setPreviewLocation(null);setFilePreview(null);setResourceKind(null);setResourceId(null);setPanelView(view);setPanelOpen(true);}}>{{files:'文件检查',changes:'本轮变更',check:'会话检查'}[view]}</Button>)}</nav>{panelOpen&&<Button variant="ghost" size="icon" className="main-toolbar__close" aria-label="关闭辅助弹窗" onClick={closeAuxiliary}><X size={15}/></Button>}</div>}</div><div className="main-canvas">
      <LocalImageLoader.Provider value={loadLocalImage}>
      {settingsOpen && identity?.user?.name === 'admin' ? <ModelSettingsPage onClose={closeDisplays}/> : imagesOpen?<ImageWorkbench key={imageWorkbenchKey}/>:resourceKind==='project'?<ProjectSettingsView key={resourceId??'new'} project={projectEditor} onClose={closeDisplays} onSave={async body=>{const current=projectEditor;const saved=current?await api.updateProject(current.id,body,current.writeETag):await api.createProject(body);await state.reload();if(editorVersion.current===settingsVersion){select({kind:'project',projectId:saved.id});if(!current){setResourceKind('project');setResourceId(saved.id);setProjectEditor(saved);}}}} onDelete={async id=>{await api.deleteProject(id,projectEditor?.writeETag);await state.reload();if(editorVersion.current===settingsVersion){if(selectionRef.current?.kind==='project'&&selectionRef.current.projectId===id)setSelection(null);closeDisplays();}}}/>:workspaceEditor?<WorkspaceCreateView key={workspaceEditor==='new'?'new':workspaceEditor.id} workspace={workspaceEditor==='new'?undefined:workspaceEditor} onClose={closeDisplays} onSave={async(body,key)=>{const current=workspaceEditor==='new'?null:workspaceEditor;const saved=await workspaceApi.save(current?.id??null,body,current?.writeETag,key);await loadWorkspaces();if(editorVersion.current===settingsVersion)select({kind:'workspace',workspaceId:saved.id});}}/>:workspace&&workspaceSession?<WorkspaceSessionView renderFilePreview={renderLinkPreview} changesOpen={workspaceChangesOpen} onChangesChange={open=>{closeAuxiliary();setWorkspaceChangesOpen(open);}} scrollRevision={scrollRevision} filesOpen={workspaceFilesOpen} onFilesChange={open=>{closeAuxiliary();setWorkspaceFilesOpen(open);}} inspectionOpen={workspaceInspectionOpen} onInspectionChange={open=>{closeAuxiliary();setWorkspaceInspectionOpen(open);}} onOpenFileLink={href=>void openFileLink(href)} key={workspaceSession.id} workspace={workspace} session={workspaceSession} onChanged={refreshWorkspaceSession}/>:workspace?<main className="flex flex-1 flex-col gap-4 overflow-auto bg-white p-6"><header className="flex items-center justify-between"><h1 className="text-xl font-semibold text-slate-800">{workspace.name}</h1><Button variant="primary"  onClick={()=>openWorkspaceSession(workspace)}>新建会话</Button></header><div className="overflow-hidden rounded-lg border border-slate-200">{workspace.projects.map(item=><div key={item.id} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0"><span className="text-sm font-medium">{item.name}</span>{item.id===workspace.defaultProjectId&&<span className="rounded bg-emerald-50 px-2 py-0.5 text-xs text-emerald-800">默认项目</span>}<span className="min-w-0 break-all font-mono text-xs text-slate-500">{item.rootPath}</span></div>)}</div></main>:project?<ProjectSessionView scrollRevision={scrollRevision} onOpenFileLink={href=>void openFileLink(href)} project={project} session={projectSession}/>:<main className="surface"><div className="empty-state"><h1>{state.loading?'正在加载…':'选择工作区或独立项目'}</h1><p>从左侧创建工作区，或打开已有会话。</p></div></main>}
      </LocalImageLoader.Provider>
    </div></section>
    {selection?.kind==='project'&&renderLinkPreview(projectSession)}
    <RoleDirectory open={rolesOpen&&!roleTarget} roles={state.agents} onRefresh={state.reload} onEdit={target=>{setRolesOpen(false);setRoleTarget(target);}}/>
    {panelOpen&&project&&<ContextPanel key={`${project.id}:${projectSession.sessionId}:${panelView}`} visible={!roleTarget} panelView={panelView} selectedProject={project} session={projectSession} resourceKind={resourceKind} resourceId={resourceId} selectedResource={resourceKind==='mcp'?state.mcps.find(item=>item.id===resourceId)??null:null} projects={state.projects} agents={state.agents} mcps={state.mcps} selected={inspectionEntryId??projectSession.tree.activeLeafId} onSelect={setInspectionEntryId} onLocate={id=>{closeAuxiliary();const current=selectionRef.current;requestAnimationFrame(()=>{if(current!==selectionRef.current)return;if(!locateSessionEntry(id)){state.setError('节点当前不可用，已刷新会话树。');void projectSession.refresh();}});}} initialPreview={filePreview} previewLine={previewLocation?.line} onClose={closeAuxiliary} onOpenFile={preview=>{previewRequest.current++;setPreviewLocation(null);setFilePreview(preview);}} onOpenResource={openResource} onSaveResource={(kind,id,body)=>void state.saveResource(kind,id,body)} onDeleteResource={(kind,id)=>void state.deleteResource(kind,id)}/>}
    </InspectionControls.Provider>
    </InspectionControlsRef.Provider>
    {createProjectSessionOpen&&<ProjectSessionCreateDialog projects={state.projects.filter(p=>p.status==='active'&&!p.isRecent)} workspaces={workspaces} onSelectWorkspace={openWorkspaceSession} creatingProjectId={creatingProjectId} onClose={()=>setCreateProjectSessionOpen(false)} onSelectProject={(id,body)=>void createProjectSession(id,body)} onCreateProject={()=>openResource('project')}/>}
    {newSessionWorkspace&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-5"><section role="dialog" aria-modal="true" aria-labelledby="workspace-session-title" className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl"><h2 id="workspace-session-title" className="text-lg font-semibold">新建工作区会话</h2><label className="mt-4 block text-sm">默认工作目录<select className="mt-2 block w-full rounded-md border border-slate-200 p-2" value={defaultProject} disabled={creatingWorkspaceSession} onChange={event=>setDefaultProject(event.target.value)}>{newSessionWorkspace.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><ErrorToast message={sessionError} onDismiss={()=>setSessionError('')}/><footer className="mt-5 flex justify-end gap-3"><Button disabled={creatingWorkspaceSession} onClick={()=>setNewSessionWorkspace(null)}>取消</Button><Button variant="primary" disabled={creatingWorkspaceSession}  onClick={()=>void createWorkspaceSession()}>{creatingWorkspaceSession?'创建中…':'创建会话'}</Button></footer></section></div>}
    <ErrorToast message={state.error} onDismiss={()=>state.setError('')}/>
  </div>{deletingSessionId!==null&&<div className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-900/30" role="status" aria-live="polite"><div className="rounded-lg bg-white px-6 py-4 text-sm text-slate-700 shadow-lg">正在删除会话…请等待操作结束。</div></div>}</>;
}
