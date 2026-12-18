import type { Project } from '../../../domain/models';
import { SessionConversationView } from '../session-conversation-view';
import type { useProjectSession } from './use-project-session';
export function ProjectSessionView({scrollRevision,onOpenFileLink,project,session}:{scrollRevision?:number;onOpenFileLink?:(href:string)=>void;project:Project;session:ReturnType<typeof useProjectSession>}) {
  const active=session.sessions.find(item=>item.id===session.sessionId);
  if(!active)return <main className="surface"><div className="empty-state"><h1>{project.isRecent?'最近会话':project.name}</h1><p>从左侧选择已有会话，或新建会话开始。</p></div></main>;
  return <SessionConversationView assistantProjectId={project.id} scrollRevision={scrollRevision} allowedActions={active?.allowedActions} onOpenFileLink={onOpenFileLink} title={project.isRecent?'最近会话':project.name} purpose={active?.purpose} label={project.isRecent?'会话':'项目会话'} session={{...session,send:(text,references,webSearch,toolSearch,tools)=>session.send(text,false,references,webSearch,toolSearch,tools)}}/>;
}
