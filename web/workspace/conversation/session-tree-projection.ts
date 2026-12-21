import type { SessionTree } from "../../domain/models";
import type { TemporaryNode } from "./use-session-tree";

export type ContentBlock = { type: string; text?: string; thinking?: string; name?: string; id?: string; arguments?: unknown; [key: string]: unknown };
export function contentBlocks(content: unknown): ContentBlock[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return content == null ? [] : [{ type: "unknown", value: content }];
  return content.map(block => block && typeof block === "object" && typeof block.type === "string" ? block : { type: "unknown", value: block });
}

type Entry = SessionTree['entries'][number]['entry'];
export type RetryGroup = { nodes: Entry[]; title: string; failed: boolean };
function assistant(entry?: Entry) {
  const message = entry?.message as Record<string, unknown> | undefined;
  return entry?.type === 'message' && message?.role === 'assistant' ? message : undefined;
}
function emptyFailure(entry?: Entry) {
  const message = assistant(entry);
  return message?.stopReason === 'error' && contentBlocks(message.content).length === 0;
}

// Only consume consecutive attempts along a unique branch. A partial answer stays visible.
export function retryGroups(tree: SessionTree, childCounts: ReadonlyMap<string, number>) {
  const groups = new Map<string, RetryGroup>();
  const entries = tree.entries;
  const follows = (entry: Entry | undefined, parent: Entry) =>
    entry?.parentId === parent.id && childCounts.get(parent.id) === 1;
  for (let i = 0; i < entries.length; i++) {
    if (!emptyFailure(entries[i].entry)) continue;
    const nodes: Entry[] = [];
    let cursor = i;
    while (emptyFailure(entries[cursor]?.entry)) {
      const failure = entries[cursor].entry;
      const edit = entries[cursor + 1]?.entry;
      if (edit?.type !== 'context_edit' || edit.targetId !== failure.id || edit.replacement !== null || !follows(edit, failure)) break;
      nodes.push(failure, edit);
      cursor += 2;
      if (!follows(entries[cursor]?.entry, edit)) break;
    }
    if (!nodes.length) continue;
    const last = nodes[nodes.length - 1];
    const next = entries[cursor]?.entry;
    const result = follows(next, last) ? assistant(next) : undefined;
    const count = nodes.length / 2;
    const recovered = result && result.errorMessage == null && (result.stopReason === 'stop' || result.stopReason === 'toolUse');
    const failed = !!result && emptyFailure(next);
    if (failed) nodes.push(next);
    const title = recovered ? `重试 ${count} 次，已恢复` : failed ? `重试 ${count} 次后仍失败` : `请求失败 ${count} 次`;
    const group = { nodes, title, failed };
    for (const node of nodes) groups.set(node.id, group);
    i += nodes.length - 1;
  }
  return groups;
}

export function treeRelations(tree: SessionTree) {
  const entries = new Map(tree.entries.map(item => [item.entry.id, item.entry]));
  const active = new Set<string>(), children = new Map<string, number>();
  let id = tree.activeLeafId;
  while (id && !active.has(id)) { active.add(id); id = entries.get(id)?.parentId ?? null; }
  for (const { entry } of tree.entries) if (entry.parentId && entry.parentId !== entry.id && entries.has(entry.parentId)) children.set(entry.parentId, (children.get(entry.parentId) ?? 0) + 1);
  return { entries, active, children };
}
export function temporaryMessage(node: TemporaryNode): Record<string, unknown> | null {
  for (let i = node.events.length - 1; i >= 0; i--) {
    const payload = node.events[i].payload as { message?: Record<string, unknown> } | null;
    if (payload?.message) return payload.message;
  }
  return null;
}
