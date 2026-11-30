import { DomainError } from '@/domain/errors';
import { defaultTools, type ToolCatalog, type ToolOptions } from '@/domain/tool-options';
import type { CheckPath } from './ports/path-decision';

export type ToolRun = { enabledTools: string[]; checkPath?: CheckPath; checkWritePath?: CheckPath; guestBash?: boolean };
export type PrepareToolRun = (options: ToolOptions, toolSearch: boolean, roots: () => string[] | { read: string[]; write: string[]; siblingProjects?: string[] }, catalog?: import('@/domain/tool-options').ToolCatalog) => Promise<ToolRun>;
const conflict = () => new DomainError('TOOL_CONFIGURATION_CONFLICT', '本轮工具选择不兼容，请检查路径决策和联网搜索设置', 409, true);

export function parseToolOptions(value: unknown): ToolOptions | undefined {
  if (value === undefined) return;
  const item = value as Partial<ToolOptions> | null;
  if (!item || typeof item !== 'object' || Object.keys(item).length !== 2 || typeof item.decisionEnabled !== 'boolean' ||
      !Array.isArray(item.enabledTools) || item.enabledTools.length > 128 || item.enabledTools.some(name => typeof name !== 'string' || !name.trim())) {
    throw new DomainError('INVALID_INPUT', 'toolOptions 必须提供 enabledTools 和 decisionEnabled', 400, true);
  }
  return { enabledTools: [...new Set(item.enabledTools)].sort(), decisionEnabled: item.decisionEnabled };
}

export function toolOptionsForDigest(options: ToolOptions | undefined, toolSearch: boolean) {
  if (!options || (!options.decisionEnabled && options.enabledTools.includes('web_fetch') === toolSearch &&
    JSON.stringify(options.enabledTools) === JSON.stringify([...defaultTools, ...(toolSearch ? ['web_fetch'] : [])].sort()))) return {};
  return { toolOptions: options };
}

export function validateToolSelection(options: ToolOptions, toolSearch: boolean, catalog: ToolCatalog) {
  const decision = catalog.items.find(item => item.kind === 'path_decision');
  if (options.decisionEnabled && !decision?.available) throw new DomainError('TOOL_UNAVAILABLE', '路径决策当前不可用', 409, true);
  for (const name of options.enabledTools) {
    const item = catalog.items.find(item => item.kind === 'tool' && item.id === name);
    if (!item) throw new DomainError('INVALID_INPUT', `未知工具：${name}`, 400, true);
    if (!item.available) throw new DomainError('TOOL_UNAVAILABLE', `${item.name}当前不可用`, 409, true);
    if (item.incompatibleWith.some(id => options.enabledTools.includes(id) || (id === decision?.id && options.decisionEnabled))) throw conflict();
  }
  if (options.enabledTools.includes('web_fetch') !== toolSearch) throw conflict();
}
