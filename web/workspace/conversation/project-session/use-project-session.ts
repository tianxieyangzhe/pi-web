import { subscribeApplicationResource } from '../../../api/application-events';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../api/client";
import type { ConversationMessage, Project, Session } from "../../../domain/models";
import { useSessionTree } from "../use-session-tree";

export function useProjectSession(project: Project | null, preferredSessionId?: string) {
  const [sessions, setSessions] = useState<Session[]>([]), [storedSessionId, setSessionId] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [loadedProjectId, setLoadedProjectId] = useState<string | null>(null);
  const sessionId = project && loadedProjectId === project.id && storedSessionId === preferredSessionId ? storedSessionId : null;
  const loadVersion = useRef(0);
  const [failedSelection,setFailedSelection]=useState<string>();
  const base = project && sessionId ? `/api/projects/${project.id}/sessions/${sessionId}` : null;
  const state = useSessionTree(base, () => api.listMessages(project!.id, sessionId!));
  const selected = useRef(base); selected.current = base;
  const load = useCallback(async (nextProject: Project, preferred?: string | null) => {
    const version = ++loadVersion.current, nextSessions = await api.listSessions(nextProject.id);
    if (version !== loadVersion.current) return;
    setSessions(nextSessions); setSessionId(preferred && nextSessions.some(item => item.id === preferred) ? preferred : null); setLoadedProjectId(nextProject.id);
  }, []);
  const projectId=project?.id;
  useEffect(() => {
    setFailedSelection(undefined);
    if (!projectId) { loadVersion.current++; setLoadedProjectId(null); setSessionId(null); return; }
    return subscribeApplicationResource<Session[]>(`/api/projects/${projectId}/sessions`,next=>{
      setSessions(next);setLoadedProjectId(projectId);
      const selectedId=preferredSessionId&&next.some(item=>item.id===preferredSessionId)?preferredSessionId:null;
      setSessionId(selectedId);
      setFailedSelection(selectedId?undefined:preferredSessionId);
    },message=>{setFailedSelection(preferredSessionId);state.setError(message);});
  }, [projectId,preferredSessionId]);
  const compacting=state.compacting;
  async function send(content: string, _steer = false, references?: import("../../../../src/domain/message-references").MessageReference[], webSearch?: boolean, toolSearch?: boolean, tools?: import("../../../../src/domain/tool-options").ToolOptions) {
    if (!state.ready || compacting || stopping) throw new Error("会话尚未就绪、正在压缩或停止");
    try { await state.send(content, references, webSearch, toolSearch, tools); } catch (cause) { state.setError(cause instanceof Error ? cause.message : "无法发送项目消息"); throw cause; }
  }
  async function interrupt() {
    if (!project || !sessionId) return; const target = base; setStopping(true);
    try { const updated = await api.interruptProjectSession(project.id, sessionId); if (selected.current === target) setSessions(current => current.map(item => item.id === updated.id ? updated : item)); }
    catch (cause) { if (selected.current === target) state.setError(cause instanceof Error ? cause.message : "无法停止项目会话"); } finally { if (selected.current === target) setStopping(false); }
  }
  async function restore() { if (!project || !sessionId) return; try { await api.restoreProjectSession(project.id, sessionId); state.retryOpen(); } catch (cause) { state.setError(cause instanceof Error ? cause.message : "无法恢复项目会话"); } }
  async function end() { if (!project || !sessionId) return; try { state.close();await api.endProjectSession(project.id, sessionId);await state.refresh(); } catch (cause) { state.setError(cause instanceof Error ? cause.message : "无法关闭会话"); } }
  const messages = useMemo<ConversationMessage[]>(()=>state.tree.entries.flatMap(({ entry }) => (entry.message as { role?: string } | undefined)?.role === "user" ? [{ id: entry.id, sessionId: sessionId ?? "", role: "user" as const, content: "", createdAt: entry.timestamp }] : []),[state.tree.entries,sessionId]);
  const removeDeletedSession = (id: string) => { loadVersion.current++; setSessions(current => current.filter(item => item.id !== id)); setSessionId(current => current === id ? null : current); };
  return { ...state, selectionFailed:!!preferredSessionId&&failedSelection===preferredSessionId, removeDeletedSession, sessions, sessionId, messages, activities: [], liveEntries: [], streamingText: "", canStop: state.running, stopping, compacting, loadedProjectId, reload: async () => { if(project)await load(project,sessionId); }, selectSession: async (id: string) => { setSessionId(id); setStopping(false); state.setCompacting(false); }, send, interrupt, restore, end };
}
