import { randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DocumentToolError, requireToolPaths, sameDocumentFile as sameFile, sameDocumentObject as sameObject, type DocumentContext, type DocumentFilesystem, type DocumentInput, type DocumentResult, type DocumentSnapshot } from './ports/documents';

const occupied = new Set<string>();
const fail = (code: string, description: string): never => { throw new DocumentToolError(code, description); };
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

function resolveInput(cwd: string, path: string) {
  if (!path || Buffer.byteLength(path) > 4096 || /[\0*?`]|^[A-Za-z][\w+.-]*:\/\/|^~|\$[\w{(]/u.test(path)) fail('INVALID_INPUT', '请输入有效的文件系统路径');
  return resolve(cwd, path);
}

const inside = (root: string, target: string) => {
  const path = relative(root, target);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
};

type Engine = (format: string, input: DocumentInput, signal: AbortSignal, bytes?: Uint8Array, image?: Uint8Array, validate?: boolean) => Promise<DocumentResult>;

export async function executeDocumentTool(format: string, input: DocumentInput, context: DocumentContext, engine: Engine, files: DocumentFilesystem, immutableRoot: string) {
  const { cwd, checkPath } = context;
  const writeCheck = context.checkWritePath ?? checkPath;
  const { physicalPath, entry, snapshot, syncDirectory } = files;
  const timeout = AbortSignal.timeout(120_000);
  const signal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
  const target = resolveInput(cwd, input.path);
  const source = input.source_path === undefined ? target : resolveInput(cwd, input.source_path);
  const imagePath = input.params?.image_path === undefined ? undefined : resolveInput(cwd, input.params.image_path);
  const outputDir = input.output_dir === undefined ? undefined : resolveInput(cwd, input.output_dir);
  const write = ['update_doc', 'update_cell', 'update_range', 'save', 'create_workbook', 'create_pdf'].includes(input.operation);
  const exclusive = Boolean(input.source_path) || ['create_workbook', 'create_pdf'].includes(input.operation);
  const mayCreate = exclusive || (format === 'docx' && input.operation === 'update_doc' && !input.params?.old_text);
  const locks: string[] = [], createdDirectories: string[] = [];
  let temporary: string | undefined;
  let committed = false;
  let failure: unknown;
  const checked = (paths: string[], write = false) => requireToolPaths((write ? writeCheck : checkPath), paths);
  const acquire = async (paths: string[]) => {
    const keys = [...new Set(await Promise.all(paths.map(physicalPath)))].sort();
    for (const key of keys) {
      if (locks.includes(key)) continue;
      if (occupied.has(key)) fail('TOOL_BUSY', '文档路径正被另一个工具调用占用');
      occupied.add(key); locks.push(key);
    }
  };
  const verifyImmutable = async (path: string) => {
    if(context.mutableAttachmentRoot && inside(context.mutableAttachmentRoot,path) && inside(await physicalPath(context.mutableAttachmentRoot),await physicalPath(path)))return;
    if (inside(immutableRoot, path) || inside(await physicalPath(immutableRoot), await physicalPath(path))) fail('IMMUTABLE_SOURCE', '上传附件必须保留原件，请指定新的输出位置');
  };
  const ensureDirectory = async (path: string): Promise<void> => {
    const missing: string[] = [];
    let current = path;
    for (;;) {
      const state = await files.stat(current).catch(error => { if (absent(error)) return undefined; throw error; });
      if (state) {
        if (!state.isDirectory()) fail('INVALID_INPUT', '输出位置的上级路径必须是目录');
        break;
      }
      missing.unshift(current);
      current = dirname(current);
    }
    if (!missing.length) return;
    await checked(missing, true);
    for (const folder of missing) {
      signal.throwIfAborted();
      await files.mkdir(folder);
      createdDirectories.push(folder);
    }
  };
  const dto = (data: unknown, path: string, size: number, notice: string[] = []) => {
    if (data === undefined || Buffer.byteLength(JSON.stringify(data)) > 512 * 1024) fail('LIMIT_EXCEEDED', '文档结果超过 512 KiB');
    return { operation: input.operation, file: { path: relative(cwd, path), name: basename(path), format, size }, data, notice };
  };
  const recheckSource = async (original: DocumentSnapshot | undefined) => {
    if (!original) return;
    await checked([source]);
    let current;
    try { current = await snapshot(source, signal); }
    catch (error) { if (signal.aborted) throw error; fail('FILE_CHANGED', '提交前无法重新核验源文件'); }
    if (!current || !sameFile(original.identity, current.identity) || original.hash !== current.hash) fail('FILE_CHANGED', '提交前源文件发生变化');
  };
  try {
    if (input.source_path && source === target) fail('INVALID_INPUT', '源文件和输出文件必须不同');
    if (Buffer.byteLength(JSON.stringify(input)) > 2 * 1024 * 1024 || [input.content, input.params?.old_text].some(value => value !== undefined && Buffer.byteLength(value) > 1024 * 1024)) {
      fail('LIMIT_EXCEEDED', '工具输入或文本超过限额');
    }
    await checked([source, ...(imagePath ? [imagePath] : [])]);
    if (write || outputDir) await checked([target, ...(outputDir ? [outputDir, dirname(outputDir)] : [])], true);
    signal.throwIfAborted();
    await acquire([target, source, ...(imagePath ? [imagePath] : []), ...(outputDir ? [outputDir] : [])]);
    if (write) await verifyImmutable(target);
    if (outputDir) await verifyImmutable(outputDir);
    const targetEntry = await entry(target);
    if (exclusive && targetEntry) fail('FILE_EXISTS', '输出文件已存在');
    if (write && targetEntry && !targetEntry.isFile()) fail('INVALID_INPUT', '写入目标必须是普通文件');
    const existingSource = !exclusive || input.source_path;
    const original = existingSource ? await snapshot(source, signal).catch(error => {
      if (mayCreate && !input.source_path && absent(error)) return undefined;
      throw error;
    }) : undefined;
    const image = imagePath ? await snapshot(imagePath, signal) : undefined;
    const result = await engine(format, input, signal, original?.bytes, image?.bytes);
    signal.throwIfAborted();
    if (outputDir) {
      if (!original || !result.images) return fail('ENGINE_UNAVAILABLE', '图片引擎未提供提取结果');
      if (!result.images.length) return dto({ images: [] }, target, original.bytes.length);
      const finalPath = join(outputDir, `pdf-images-${randomUUID()}`);
      const tempPath = join(outputDir, `.pi-images-${randomUUID()}`);
      const names = result.images.map((_, index) => `image-${String(index + 1).padStart(4, '0')}.png`);
      const imagePaths = names.map(name => join(finalPath, name));
      const tempImages = names.map(name => join(tempPath, name));
      await checked([outputDir, finalPath, ...imagePaths], true);
      await checked([tempPath, ...tempImages], true);
      await acquire([finalPath, tempPath]);
      const response = dto({ images: result.images.map((item, index) => ({
        path: relative(cwd, imagePaths[index]), name: names[index], size: item.bytes.length,
        width: item.width, height: item.height, pages: item.pages,
      })) }, target, original.bytes.length, result.notice);
      await ensureDirectory(outputDir);
      const parent = await files.stat(outputDir);
      await files.mkdir(tempPath, 0o700);
      temporary = tempPath;
      for (const [index, item] of result.images.entries()) {
        signal.throwIfAborted();
        const file = await files.createExclusive(tempImages[index], 0o600);
        try { await file.writeFile(item.bytes); await file.sync(); }
        finally { await file.close(); }
      }
      await syncDirectory(tempPath);
      await recheckSource(original);
      await checked([outputDir, finalPath, tempPath], true);
      if (!sameObject(parent, await files.stat(outputDir))) fail('FILE_CHANGED', '输出目录已变化');
      if (await entry(finalPath)) fail('FILE_EXISTS', '图片提取目标已存在');
      signal.throwIfAborted();
      await files.rename(tempPath, finalPath);
      committed = true; temporary = undefined;
      await syncDirectory(outputDir);
      return response;
    }
    if (!write) return dto(result.data, target, original?.bytes.length ?? 0, result.notice);
    if (!result.bytes) return fail('ENGINE_UNAVAILABLE', '文档引擎未生成文件');
    const response = dto(result.data, target, result.bytes.length, result.notice);
    const parentPath = dirname(target);
    const tempPath = join(parentPath, `.pi-document-${randomUUID()}.tmp`);
    await checked([target, parentPath, tempPath], true);
    await ensureDirectory(parentPath);
    const parent = await files.stat(parentPath);
    const file = await files.createExclusive(tempPath, targetEntry ? Number(targetEntry.mode & BigInt(0o777)) : 0o600);
    temporary = tempPath;
    try { await file.writeFile(result.bytes); await file.sync(); }
    finally { await file.close(); }
    await engine(format, input, signal, (await snapshot(tempPath, signal)).bytes, undefined, true);
    await recheckSource(original);
    if (image && imagePath) {
      await checked([imagePath]);
      const current = await snapshot(imagePath, signal);
      if (current.hash !== image.hash || !sameFile(current.identity, image.identity)) fail('FILE_CHANGED', '插图文件已变化');
    }
    await checked([target, parentPath, tempPath], true);
    if (!sameObject(parent, await files.stat(parentPath))) fail('FILE_CHANGED', '目标父目录已变化');
    signal.throwIfAborted();
    if (targetEntry) {
      const current = await entry(target);
      if (!current || !sameFile(targetEntry, current)) fail('FILE_CHANGED', '目标文件已变化');
      signal.throwIfAborted();
      await files.rename(tempPath, target);
      committed = true; temporary = undefined;
    } else {
      await files.link(tempPath, target);
      committed = true;
      await files.unlink(tempPath);
      temporary = undefined;
    }
    await syncDirectory(parentPath);
    return response;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    failure = committed ? new DocumentToolError('COMMIT_UNKNOWN', '文件已进入发布阶段，无法确认最终提交状态') :
      error instanceof DocumentToolError ? error : signal.aborted ? new DocumentToolError(timeout.aborted && signal.reason === timeout.reason ? 'EXECUTION_TIMEOUT' : 'EXECUTION_CANCELLED', '文档执行已停止') :
      new DocumentToolError(code === 'ENOENT' ? 'FILE_NOT_FOUND' : code === 'EEXIST' ? 'FILE_EXISTS' : code === 'EACCES' || code === 'EPERM' ? 'FILE_ACCESS_DENIED' : 'DOCUMENT_WRITE_FAILED',
        code === 'ENOENT' ? '需要读取的文件不存在' : code === 'EEXIST' ? '目标已存在' : '无法完成文档文件操作');
    throw failure;
  } finally {
    try {
      if (temporary) await files.removeTemporary(temporary);
      if (!committed) for (const directory of createdDirectories.reverse()) await files.removeEmptyDirectory(directory);
    } catch {
      if (failure instanceof DocumentToolError) failure.message += '；临时位置清理未完成';
    } finally { for (const path of locks) occupied.delete(path); }
  }
}
