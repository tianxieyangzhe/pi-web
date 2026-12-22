import { readSessionImageLabel, type SessionImageReference } from '../../../src/domain/conversation-images';
import type { SessionTree } from '../../domain/models';
import { readFileBlob } from '../../api/file-download';
import { attachmentOnlyMessage, validateAttachments } from './clipboard';
import { referenceTreeProjection } from './reference-tree-projection';
import { contentBlocks } from './session-tree-projection';

// Only the currently displayed input holds these descriptors. No file I/O on recall.
type ReadyFile = File | { name: string; data: string; mimeType: string; size: number };
export type ComposerFile = ReadyFile | { name: string; originalPath: string } | SessionImageReference;

export function validateComposerFiles(files: ComposerFile[], projectCount: number) {
  const known = files.filter((file): file is ReadyFile => !('originalPath' in file) && !('imageRef' in file));
  validateAttachments(known, projectCount + files.length - known.length);
}

function parseReferences(content: unknown): ComposerFile[] {
  const blocks = contentBlocks(content);
  const files: ComposerFile[] = [];
  for (const [i, block] of blocks.entries()) {
    if (block.type === 'image') {
      const label = blocks[i - 1]?.text;
      const name = label?.startsWith('参考图片 ') ? JSON.parse(label.slice('参考图片 '.length)) : 'image';
      if (typeof name !== 'string' || typeof block.data !== 'string' || typeof block.mimeType !== 'string') throw Error();
      const data = block.data;
      const size = data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
      files.push({ name, data, mimeType: block.mimeType, size });
    } else if (block.type === 'text' && block.text?.startsWith('用户附件 ')) {
      const { name, originalPath } = JSON.parse(block.text.slice('用户附件 '.length).split('\n', 1)[0]);
      if (typeof name !== 'string' || !name || typeof originalPath !== 'string' || !originalPath) throw Error();
      files.push({ name, originalPath });
    } else if (block.type === 'text') {
      const existing = readSessionImageLabel(block.text);
      if (existing) files.push(existing);
    }
  }
  return files;
}

export function recallInput(tree: SessionTree, currentId: string | null, direction: -1 | 1) {
  const { entries } = tree;
  const start = currentId === null ? entries.length : entries.findIndex(({ entry }) => entry.id === currentId);
  if (start < 0) return null;
  for (let i = start + direction; i >= 0 && i < entries.length; i += direction) {
    const { entry } = entries[i];
    const message = entry.message as { role?: string; content?: unknown } | undefined;
    if (entry.type !== 'message' || message?.role !== 'user') continue;
    const text = contentBlocks(message.content).filter(block => block.type === 'text').map(block => block.text ?? '').join('\n');
    const linked = referenceTreeProjection(tree).attachments.get(entry.id) ?? [];
    const files = linked.flatMap(item => parseReferences(item.entry.content));
    if (!text.trim() && !files.length) continue;
    return { id: entry.id, text: files.length && text === attachmentOnlyMessage ? '' : text, files };
  }
  return null;
}

export async function resolveComposerFiles(files: ComposerFile[], sessionBase: string | null, projectCount: number) {
  validateComposerFiles(files, projectCount);
  const resolved: (ReadyFile | SessionImageReference)[] = [];
  for (const file of files) {
    if ('originalPath' in file) {
      try {
        if (!sessionBase) throw new Error('会话不可用');
        const blob = await readFileBlob(`${sessionBase}/files/download?path=${encodeURIComponent(file.originalPath)}`);
        resolved.push(new File([blob], file.name, { type: blob.type }));
      } catch (error) {
        throw new Error(`无法读取历史附件「${file.name}」${error instanceof Error ? `，${error.message}` : ''}`);
      }
    } else resolved.push(file);
    validateComposerFiles(resolved, projectCount);
  }
  return resolved;
}
