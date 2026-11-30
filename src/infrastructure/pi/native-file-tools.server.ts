import { AsyncLocalStorage } from 'node:async_hooks';
import { access, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createReadToolDefinition, createEditToolDefinition, createWriteToolDefinition, detectSupportedImageMimeTypeFromFile, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { DocumentToolError, requireToolPaths } from '@/application/ports/documents';
import type { CheckPath } from '@/application/ports/path-decision';
import { toolFailure } from './document-tools.server';

export function registerNativeFileTools(pi: ExtensionAPI, cwd: string, checkPath?: CheckPath, checkWritePath?: CheckPath) {
  if (!checkPath) {
    pi.registerTool(createReadToolDefinition(cwd));
    pi.registerTool(createEditToolDefinition(cwd));
    pi.registerTool(createWriteToolDefinition(cwd));
    return;
  }
  const failure = new AsyncLocalStorage<{ error?: DocumentToolError }>();
  async function check(paths: string[], write = false) {
    try { await requireToolPaths(write && checkWritePath ? checkWritePath : checkPath, paths); }
    catch (error) {
      if (error instanceof DocumentToolError) {
        const state = failure.getStore();
        if (state) state.error = error;
      }
      throw error;
    }
  }
  const read = createReadToolDefinition(cwd, { operations: {
    async access(path) { await check([path]); return access(path, constants.R_OK); },
    async readFile(path) { await check([path]); return readFile(path); },
    async detectImageMimeType(path) {
      await check([path]);
      return detectSupportedImageMimeTypeFromFile(path);
    },
  } });
  const edit = createEditToolDefinition(cwd, { operations: {
    async access(path) { await check([path], true); return access(path); },
    async readFile(path) { await check([path], true); return readFile(path); },
    async writeFile(path, content) { await check([path], true); return writeFile(path, content, 'utf8'); },
  } });
  const write = createWriteToolDefinition(cwd, { operations: {
    async mkdir(path) { await mkdir(path, { recursive: true }); },
    async writeFile(path, content) { await check([path], true); return writeFile(path, content, 'utf8'); },
  } });
  function wrap<T extends typeof read | typeof edit | typeof write>(tool: T, description: string): T {
    // All three factory definitions take a path and keep their own parameter validation.
    const execute = tool.execute as typeof read.execute;
    return { ...tool, description, async execute(id: string, input: Parameters<typeof execute>[1], signal: AbortSignal | undefined, update: Parameters<typeof execute>[3], context: Parameters<typeof execute>[4]) {
      return failure.run({}, async () => {
        try {
          const raw = input.path.replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/gu, ' ').replace(/^@/, '');
          if (!raw || /[*?\0]|^~|^[A-Za-z][\w+.-]*:/u.test(raw)) throw new DocumentToolError('INVALID_INPUT', '请输入单个有效文件路径');
          const path = resolve(context?.cwd ?? cwd, raw);
          const paths = [path];
          if (tool.name === 'write') {
            let parent = dirname(path);
            if (parent !== path) paths.push(parent);
            while (parent !== dirname(parent)) {
              const exists = await lstat(parent).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
              if (exists) break;
              parent = dirname(parent); paths.push(parent);
            }
          }
          await check(paths, tool.name !== 'read');
          return await execute(id, input, signal, update, context);
        } catch (error) {
          const denied = failure.getStore()?.error;
          if (denied || error instanceof DocumentToolError) return toolFailure(denied ?? error);
          throw error;
        }
      });
    } } as T;
  }
  pi.registerTool(wrap(read, "读取当前项目或工作区允许范围内的文本文件、图片和其他可读取文件。先使用路径参数定位文件；本轮每个读取路径都会经过统一路径检查。只能读取当前范围内的路径，无法确认或被拒绝的路径不会执行读取。使用offset和limit读取大文本的必要片段；DOCX、XLSX和PDF的结构化内容使用对应的Office工具读取。"));
  pi.registerTool(wrap(edit, "使用edits数组对当前项目或工作区允许范围内的文本文件进行精确修改，每项包含oldText和newText。各oldText必须在原始文件中唯一匹配，各替换区域不得重叠；所有项按同一份原始内容匹配，不依次匹配前一项修改后的内容。目标路径检查通过后才执行原生编辑，拒绝时返回原因。先读取或取得可靠内容依据；DOCX、XLSX和PDF使用对应Office工具。成功后返回原生差异。"));
  pi.registerTool(wrap(write, "在当前项目或工作区允许范围内创建或覆盖UTF-8文本文件。目标路径会经过统一路径检查；被拒绝或无法确认时不会创建目录或写入文件。仅用于TXT、MD、JSON等文本内容，不用于生成或覆盖DOCX、XLSX、PDF等二进制文档；这些格式使用对应的Office工具。"));
}
