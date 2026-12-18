import { useEffect, useState } from 'react';
import { subscribeApplicationResource } from '../../api/application-events';
import { useIdentity } from '../../auth/login-gate';
import { SessionList } from '../sidebar/session-list';
import { NavigationHeading, NavigationRow } from '../sidebar/navigation-row';
import { ErrorToast } from '../conversation/error-toast';
import type { WorkspaceRecord, WorkspaceSessionDTO } from '../../../src/domain/workspace';

type Props = {
  activity: Record<string, string[] | null>;
  deletingSessionId: string | null;
  onDeleteSession: (workspaceId: string, session: WorkspaceSessionDTO) => void;
  workspaces: WorkspaceRecord[];
  sessions: Record<string, WorkspaceSessionDTO[]>;
  selectedWorkspaceId?: string;
  selectedSessionId?: string;
  error: string;
  onRetry: () => void;
  onCreate: () => void;
  expanded: boolean;
  onToggle: () => void;
  expandedIds: Set<string>;
  onToggleWorkspace: (id: string) => void;
  onRetrySessions: (id: string) => Promise<void>;
  onSessions: (id: string, sessions: WorkspaceSessionDTO[]) => void;
  onSession: (workspaceId: string, session: WorkspaceSessionDTO) => void;
  onNewSession: (workspace: WorkspaceRecord) => void;
  onEdit: (workspace: WorkspaceRecord) => void;
};

export function WorkspaceNavigation(props: Props) {
  const isAdmin = useIdentity()?.user?.name === 'admin';
  return <section aria-label="工作区导航">
    <NavigationHeading name="工作区" expanded={props.expanded} onToggle={props.onToggle} onCreate={isAdmin ? props.onCreate : undefined} />
    <ErrorToast message={props.error} onRetry={props.onRetry}/>
    {props.workspaces.map(workspace => <WorkspaceEntry key={workspace.id} workspace={workspace} admin={isAdmin} navigation={props} />)}
  </section>;
}

function WorkspaceEntry({ workspace, admin, navigation }: { workspace: WorkspaceRecord; admin: boolean; navigation: Props }) {
  const { id, name } = workspace;
  const { onSessions, selectedWorkspaceId, selectedSessionId } = navigation;
  const expanded = navigation.expanded && navigation.expandedIds.has(id);
  const selected = selectedWorkspaceId === id;
  const subscribed = expanded || selected;
  const [error, setError] = useState('');
  useEffect(() => {
    if (!subscribed) return;
    return subscribeApplicationResource<WorkspaceSessionDTO[]>(`/api/workspaces/${id}/sessions`, sessions => {
      onSessions(id, sessions);
      setError('');
    }, setError);
  }, [id, subscribed, onSessions]);

  if (!navigation.expanded) return null;
  const sessions = navigation.sessions[id];
  const running = navigation.activity[`workspace:${id}`];
  return <div className="project-nav-entry">
    <NavigationRow name={name} expanded={expanded} selected={selected && !selectedSessionId} running={running}
      onToggle={() => navigation.onToggleWorkspace(id)} createLabel={`新建 ${name} 的会话`}
      onCreate={() => navigation.onNewSession(workspace)} onEdit={admin ? () => navigation.onEdit(workspace) : undefined} />
    {expanded && <div className="project-sessions" aria-label={`${name}的会话记录`}>
      <ErrorToast message={error} onRetry={() => void navigation.onRetrySessions(id).then(() => setError(''), cause => setError(cause instanceof Error ? cause.message : '无法加载会话'))} />
      {sessions ? <SessionList items={sessions} base={`/api/workspaces/${encodeURIComponent(id)}/sessions`}
        selectedId={selected ? selectedSessionId : undefined}
        isRunning={session => running === undefined ? session.allowedActions.includes('interrupt') : running?.includes(session.id) === true}
        onSelect={session => navigation.onSession(id, session)} onDelete={session => navigation.onDeleteSession(id, session)}
        deleting={navigation.deletingSessionId !== null} /> : !error && <p className="project-sessions__message">正在加载会话…</p>}
      {sessions?.length === 0 && <p className="project-sessions__message">暂无会话记录</p>}
    </div>}
  </div>;
}
