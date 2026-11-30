export type WorkspaceSelection =
  | { kind: 'workspace'; workspaceId: string; sessionId?: string }
  | { kind: 'project'; projectId: string; sessionId?: string };

function selectionKey(userId: string) {
  return `workspace-selection-v1:${userId}`;
}

export function restoreSessionSelection(userId: string | undefined): WorkspaceSelection | null {
  if (!userId || typeof window === 'undefined') return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(selectionKey(userId)) ?? 'null');
    if (typeof saved?.sessionId !== 'string' || !saved.sessionId) return null;
    if (saved.kind === 'project' && typeof saved.projectId === 'string' && saved.projectId) {
      return { kind: 'project', projectId: saved.projectId, sessionId: saved.sessionId };
    }
    if (saved.kind === 'workspace' && typeof saved.workspaceId === 'string' && saved.workspaceId) {
      return { kind: 'workspace', workspaceId: saved.workspaceId, sessionId: saved.sessionId };
    }
  } catch { /* Storage can be unavailable or contain an obsolete selection. */ }
  return null;
}

export function saveSessionSelection(userId: string | undefined, selection: WorkspaceSelection | null) {
  if (!userId) return;
  try {
    if (selection?.sessionId) sessionStorage.setItem(selectionKey(userId), JSON.stringify(selection));
    else sessionStorage.removeItem(selectionKey(userId));
  } catch { /* Session navigation still works without browser storage. */ }
}

export function isSelected(selection: WorkspaceSelection | null, kind: 'project' | 'project-session', id: string): boolean {
  if (selection?.kind !== 'project') return false;
  return kind === 'project-session'
    ? selection.sessionId === id
    : selection.projectId === id && !selection.sessionId;
}

export function selectedProjectId(selection: WorkspaceSelection | null): string | null {
  return selection?.kind === 'project' ? selection.projectId : null;
}
