import { imageTools } from './conversation-images';

export type ToolOptions = { enabledTools: string[]; decisionEnabled: boolean };
export type ToolCatalogItem = {
  id: string;
  kind: 'tool' | 'path_decision';
  name: string;
  description: string;
  defaultSelected: boolean;
  available: boolean;
  unavailableReason: string | null;
  incompatibleWith: string[];
};
export type ToolCatalog = { items: ToolCatalogItem[] };
export const defaultTools = ['read', 'edit', 'write', 'bash', ...imageTools];
export const documentTools = ['docx_tool', 'xlsx_tool', 'pdf_tool'] as const;
export type DocumentTool = typeof documentTools[number];
