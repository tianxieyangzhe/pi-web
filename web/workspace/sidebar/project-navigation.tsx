import { NavigationHeading, NavigationRow } from './navigation-row';
import { SessionList } from './session-list';
import {Button} from '../../components/button';
import { useAuthActions, useIdentity } from '../../auth/login-gate';
import { ErrorToast } from '../conversation/error-toast';
import {sessionLabel} from "./session-label";
import {isSelected,type WorkspaceSelection} from "./workspace-selection";
import { Plus, Settings2, LoaderCircle, Users, LogOut, Moon, Sun } from "lucide-react";
import { toggleTheme, useDarkTheme } from '../../components/theme';
import type { Project } from "../../domain/models";
import { useProjectSessionNavigation } from "./use-project-session-navigation";

type ResourceKind = "agent" | "mcp";

export function ProjectNavigation({ activity, deletingSessionId, onDeleteSession, projects, selection, navigation, projectsExpanded, onToggleProjects, creatingSessionProjectId, onNewProject, onNewScopedSession, onNewSession, workspaceNavigation, onCreateSession, onSessionSelect, onEditProject, onOpenResource, onUsers, settingsSelected, onSettings, usersSelected }: {
  onUsers?: () => void;
  usersSelected?: boolean;
  activity: Record<string, string[] | null>;
  deletingSessionId: string | null;
  onDeleteSession: (projectId: string, sessionId: string, label: string) => void;
  projects: Project[];
  projectsExpanded: boolean;
  onToggleProjects: () => void;
  selection:WorkspaceSelection|null;
  navigation: ReturnType<typeof useProjectSessionNavigation>;
  creatingSessionProjectId: string | null;
  onNewProject: () => void;
  onNewScopedSession: () => void;
  onNewSession: () => void;
  workspaceNavigation?: import("react").ReactNode;
  onCreateSession: (projectId: string) => void;
  onSessionSelect: (projectId: string, sessionId: string) => void;
  onEditProject: (projectId: string) => void;
  onOpenResource: (kind: ResourceKind) => void;
  settingsSelected?: boolean;
  onSettings?: () => void;
}) {
  const identity = useIdentity();
  const isAdmin = identity?.user?.name === 'admin';
  const authActions = useAuthActions();
  const dark = useDarkTheme();
  const themeLabel = dark ? '切换至浅色模式' : '切换至深色模式';
  const recent=projects.find(project=>project.isRecent);
  return (
      <aside className="sidebar" id="project-navigation">
        <div className="sidebar__actions">
          <div className="flex flex-col gap-2">
            {(isAdmin||recent)&&<Button variant="primary" className="w-full!" disabled={creatingSessionProjectId!==null} onClick={onNewSession}><Plus size={14} />新建会话</Button>}
            <Button variant="primary" className="w-full!" onClick={onNewScopedSession}><Plus size={14} />新建项目/工作区会话</Button>
          </div>
        </div>
        <nav className="sidebar__nav" aria-label="项目导航">
          {(isAdmin||recent)&&<section aria-label="最近会话导航">
            <div className="sidebar__label project-navigation__section-heading"><span>最近会话</span><Button variant="ghost" size="icon" className="nav-icon" type="button" aria-label="新建会话" title="新建会话" disabled={creatingSessionProjectId!==null} onClick={onNewSession}><Plus size={14}/></Button></div>
            {recent&&<div className="project-sessions" aria-label="最近会话"><ErrorToast message={navigation.errorsByProject[recent.id]} onRetry={()=>void navigation.loadProjectSessions(recent.id,true)}/>{!navigation.sessionsByProject[recent.id]&&!navigation.errorsByProject[recent.id]&&<p className="project-sessions__message">正在加载会话…</p>}{navigation.sessionsByProject[recent.id]?.length===0&&<p className="project-sessions__message">暂无会话记录</p>}<SessionList key={recent.id} initialLimit={5} items={navigation.sessionsByProject[recent.id]??[]} base={`/api/projects/${encodeURIComponent(recent.id)}/sessions`} selectedId={selection?.kind==='project'&&selection.projectId===recent.id?selection.sessionId:undefined} isRunning={session=>activity[`project:${recent.id}`]?.includes(session.id)??false} onSelect={session=>onSessionSelect(recent.id,session.id)} onDelete={session=>onDeleteSession(recent.id,session.id,sessionLabel(session))} deleting={deletingSessionId!==null}/></div>}
          </section>}
          {workspaceNavigation}
          <NavigationHeading name="项目" expanded={projectsExpanded} onToggle={onToggleProjects} onCreate={isAdmin ? onNewProject : undefined} />
          {projectsExpanded && projects.filter(project=>!project.isRecent).map((project) => (
            <div className="project-nav-entry" key={project.id}>
              <NavigationRow name={project.name} expanded={navigation.expandedProjectIds.has(project.id)}
                selected={isSelected(selection, 'project', project.id)} running={activity[`project:${project.id}`]}
                onToggle={() => navigation.toggleProject(project.id)} createLabel={`新建 ${project.name} 的项目会话`}
                disabled={project.status !== 'active' || creatingSessionProjectId !== null}
                onCreate={() => onCreateSession(project.id)} onEdit={isAdmin ? () => onEditProject(project.id) : undefined} />
              {navigation.expandedProjectIds.has(project.id) && (
                <div className="project-sessions" aria-label={`${project.name}的会话记录`}>
                  {navigation.loadingProjectIds.has(project.id) && <div className="project-sessions__message" role="status">正在加载会话记录…</div>}
                  <ErrorToast message={navigation.errorsByProject[project.id]} onRetry={() => void navigation.loadProjectSessions(project.id, true)}/>
                  {!navigation.loadingProjectIds.has(project.id) && !navigation.errorsByProject[project.id] && (navigation.sessionsByProject[project.id] ?? []).length === 0 && <div className="project-sessions__message">暂无独立会话记录</div>}
                  <SessionList key={project.id} items={navigation.sessionsByProject[project.id]??[]} base={`/api/projects/${encodeURIComponent(project.id)}/sessions`} selectedId={selection?.kind==='project'&&selection.projectId===project.id?selection.sessionId:undefined} isRunning={session=>activity[`project:${project.id}`]===undefined?session.allowedActions.interrupt.allowed:activity[`project:${project.id}`]?.includes(session.id)===true} onSelect={session=>onSessionSelect(project.id,session.id)} onDelete={session=>onDeleteSession(project.id,session.id,sessionLabel(session))} deleting={deletingSessionId!==null}/>
                </div>
              )}
            </div>
          ))}
        </nav>
        <footer className="sidebar__footer">
          {isAdmin && <Button variant="ghost" size="row" onClick={() => onOpenResource("agent")}><Settings2 size={14} />助手</Button>}
          {onUsers && <Button variant="ghost" size="row" selected={usersSelected} aria-current={usersSelected ? 'page' : undefined} onClick={onUsers}><Users size={14} />访客</Button>}
          {isAdmin && <Button variant="ghost" size="row" onClick={() => onOpenResource("mcp")}><Settings2 size={14} />MCP</Button>}
          <div className="flex min-w-0 items-center justify-end gap-1">
            {isAdmin && onSettings && <Button variant="ghost" size="row" selected={settingsSelected} aria-current={settingsSelected ? 'page' : undefined} onClick={onSettings}><Settings2 size={14} />设置</Button>}
            <Button type="button" variant="ghost" size="icon" title={themeLabel} aria-label={themeLabel} onClick={toggleTheme}>
              {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            </Button>
          </div>
          {identity?.guestMode && identity.authenticated && authActions && <Button variant="ghost" size="row" type="button" disabled={authActions.loggingOut} aria-busy={authActions.loggingOut} onClick={() => void authActions.logout()}>{authActions.loggingOut ? <LoaderCircle size={14} className="motion-safe:animate-spin" /> : <LogOut size={14} />}<span className="shrink-0">{authActions.loggingOut ? '正在退出…' : '退出'}</span><span className="min-w-0 truncate font-normal text-slate-400" title={identity.user?.name}>{identity.user?.name}</span></Button>}
        </footer>
      </aside>
  );
}
