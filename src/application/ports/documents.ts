import type { CheckPath } from './path-decision';

export class DocumentToolError extends Error {
  constructor(readonly code: string, description: string, readonly path?: string | null) { super(description); }
}

export async function requireToolPaths(checkPath: CheckPath | undefined, paths: string[]) {
  if (!checkPath) return;
  let result;
  try { result = await checkPath(paths); }
  catch { throw new DocumentToolError('TOOL_DECISION_UNAVAILABLE', '路径检查暂不可用'); }
  if (!result.allowed) {
    const code = result.code === 'PATH_CHECK_UNAVAILABLE' ? 'TOOL_DECISION_UNAVAILABLE' : result.code === 'PATH_INPUT_INVALID' ? 'INVALID_INPUT' : 'TOOL_DECISION_DENIED';
    throw new DocumentToolError(code, result.description, result.path);
  }
}

export type DocumentContext = { mutableAttachmentRoot?: string; cwd: string; signal?: AbortSignal; checkPath?: CheckPath; checkWritePath?: CheckPath };
export type DocumentInput = { path: string; operation: string; source_path?: string; output_dir?: string; content?: string; params?: { image_path?: string; old_text?: string } };
export type DocumentImage = { bytes: Uint8Array; width: number; height: number; pages: number[] };
export type DocumentResult = { data?: unknown; bytes?: Uint8Array; images?: DocumentImage[]; notice?: string[] };

export type DocumentIdentity = { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint };
export const sameDocumentObject = (first: DocumentIdentity, second: DocumentIdentity) => first.dev === second.dev && first.ino === second.ino;
export const sameDocumentFile = (first: DocumentIdentity, second: DocumentIdentity) => sameDocumentObject(first, second) && first.size === second.size && first.mtimeNs === second.mtimeNs && first.ctimeNs === second.ctimeNs;
type DocumentEntry = DocumentIdentity & { mode: bigint; isFile(): boolean; isDirectory(): boolean };
type TemporaryFile = { writeFile(bytes: Uint8Array): Promise<void>; sync(): Promise<void>; close(): Promise<void> };
export type DocumentSnapshot = { bytes: Uint8Array; identity: DocumentIdentity; hash: string };
export interface DocumentFilesystem {
  physicalPath(path: string): Promise<string>;
  entry(path: string): Promise<DocumentEntry | undefined>;
  stat(path: string): Promise<DocumentEntry>;
  mkdir(path: string, mode?: number): Promise<void>;
  createExclusive(path: string, mode: number): Promise<TemporaryFile>;
  snapshot(path: string, signal: AbortSignal): Promise<DocumentSnapshot>;
  syncDirectory(path: string): Promise<void>;
  rename(source: string, target: string): Promise<void>;
  link(source: string, target: string): Promise<void>;
  unlink(path: string): Promise<void>;
  removeTemporary(path: string): Promise<void>;
  removeEmptyDirectory(path: string): Promise<void>;
}
