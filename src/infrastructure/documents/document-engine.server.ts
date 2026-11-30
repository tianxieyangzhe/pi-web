import { accessSync, constants, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import * as nodeModule from 'node:module';
import { DocumentToolError, type DocumentInput, type DocumentResult } from '@/application/ports/documents';
import type { DocumentTool } from '@/domain/tool-options';

const releaseDirectory = join(process.cwd(), 'runtime', 'documents');
const engineDirectory = existsSync(releaseDirectory)
  ? releaseDirectory
  : join(process.cwd(), 'src', 'infrastructure', 'documents');
const workerEntry = join(engineDirectory, 'document-worker.cjs');
const fontFile = join(engineDirectory, 'assets', 'NotoSansSC.ttf');
const licenseFile = join(engineDirectory, 'assets', 'OFL.txt');
// Keep this as a namespace call so Webpack leaves the runtime path to Node.
const workerRequire = nodeModule.createRequire(workerEntry);
const modulesForTool = {
  docx_tool: ['docx', 'sharp'],
  xlsx_tool: ['exceljs'],
  pdf_tool: ['pdfkit', 'pdfjs-dist/legacy/build/pdf.mjs', 'sharp'],
};

function isReadable(file: string) {
  try {
    accessSync(file, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export function documentUnavailableReason(tool: DocumentTool) {
  if (!isReadable(workerEntry)) return '文档引擎入口 document-worker.cjs 不可读';
  for (const name of ['fflate', 'linkedom', ...modulesForTool[tool]]) {
    try {
      workerRequire.resolve(name);
    } catch {
      return `文档引擎无法加载依赖 ${name}`;
    }
  }
  if (tool === 'pdf_tool') {
    if (!isReadable(fontFile)) return 'PDF 中文字体 NotoSansSC.ttf 不可读';
    if (!isReadable(licenseFile)) return 'PDF 字体许可证 OFL.txt 不可读';
  }
  return null;
}

export async function runDocumentEngine(format: string, input: DocumentInput, signal: AbortSignal, bytes?: Uint8Array, image?: Uint8Array, validate = false): Promise<DocumentResult> {
  signal.throwIfAborted();
  const font = input.operation === 'create_pdf' && !validate
    ? await readFile(fontFile, { signal }).catch(() => {
      if (signal.aborted) throw signal.reason;
      throw new DocumentToolError('ENGINE_UNAVAILABLE', '文档引擎缺少中文字体');
    })
    : undefined;
  signal.throwIfAborted();
  const worker = new Worker(workerEntry, { resourceLimits: { maxOldGenerationSizeMb: 256 } });
  let abort: () => void = () => {};
  try {
    return await new Promise<DocumentResult>((resolve, reject) => {
      abort = () => reject(signal.reason);
      worker.once('message', (message: { result?: DocumentResult; error?: { code: string; description: string } }) => {
        if (message.error) reject(new DocumentToolError(message.error.code, message.error.description));
        else if (message.result) resolve(message.result);
        else reject(new DocumentToolError('ENGINE_UNAVAILABLE', '文档引擎未返回结果'));
      });
      worker.once('error', () => reject(new DocumentToolError('ENGINE_UNAVAILABLE', '文档引擎无法运行')));
      worker.once('exit', () => reject(new DocumentToolError('ENGINE_UNAVAILABLE', '文档引擎提前退出')));
      signal.addEventListener('abort', abort, { once: true });
      worker.postMessage({ format, input, bytes, image, font, validate });
    });
  } finally {
    signal.removeEventListener('abort', abort);
    await worker.terminate();
  }
}
