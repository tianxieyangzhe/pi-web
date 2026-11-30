import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Value } from 'typebox/value';
import { documentSchemas, documentDescriptions, controlledDocumentDescriptions } from './document-tool-schemas';
import { executeDocumentTool } from '@/application/document-tool-service';
import { DocumentToolError, type DocumentInput } from '@/application/ports/documents';
import type { CheckPath } from '@/application/ports/path-decision';
import { runDocumentEngine, documentUnavailableReason } from '@/infrastructure/documents/document-engine.server';
import { nodeDocumentFiles } from '@/infrastructure/documents/document-files.server';
import type { DocumentTool } from '@/domain/tool-options';

const formatFor = { docx_tool: 'docx', xlsx_tool: 'xlsx', pdf_tool: 'pdf' } as const;

export function toolFailure(error: unknown) {
  const details = error instanceof DocumentToolError
    ? { code: error.code, description: error.message, ...(error.path === undefined ? {} : { path: error.path }) }
    : { code: 'ENGINE_UNAVAILABLE', description: '无法运行文档工具' };
  return { content: [{ type: 'text' as const, text: JSON.stringify(details) }], details, isError: true };
}

export function registerDocumentTools(pi: ExtensionAPI, cwd: string, immutableRoot: string, checkPath?: CheckPath, checkWritePath?: CheckPath, mutableAttachmentRoot?: string) {
  for (const name of Object.keys(formatFor) as DocumentTool[]) {
    if (documentUnavailableReason(name)) continue;
    pi.registerTool<(typeof documentSchemas)[DocumentTool], unknown>({
      name, label: name, defaultActive: false,
      description: (checkPath ? controlledDocumentDescriptions : documentDescriptions)[name],
      parameters: documentSchemas[name],
      async execute(_id, input, signal) {
        try {
          if (!Value.Check(documentSchemas[name], input)) throw new DocumentToolError('INVALID_INPUT', '参数不符合当前文档操作的格式');
          const value = await executeDocumentTool(formatFor[name], input as DocumentInput, { cwd, checkPath, checkWritePath, signal, mutableAttachmentRoot }, runDocumentEngine, nodeDocumentFiles, immutableRoot);
          return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], details: value };
        } catch (error) { return toolFailure(error); }
      },
    });
  }
}
