import { createPathDecision } from '@/application/path-decision-service';
import { PathDecisionSetupError } from '@/application/ports/path-decision';
import { validateToolSelection } from '@/application/tool-catalog-service';
import { DomainError } from '@/domain/errors';
import { isImageTool } from '@/domain/conversation-images';
import { defaultTools, type ToolCatalog, type ToolOptions } from '@/domain/tool-options';
import { documentUnavailableReason } from '@/infrastructure/documents/document-engine.server';
import { guestReadPolicy } from '@/infrastructure/paths/guest-read-policy.server';
import { nodePathIdentity } from '@/infrastructure/paths/path-identity.server';
import { workspaceDependencyRoots } from '@/infrastructure/paths/workspace-dependencies.server';
import { documentDescriptions } from '@/infrastructure/pi/document-tool-schemas';
import { guestBashAvailable, guestBashDescription } from '@/infrastructure/pi/guest-bash.server';

const descriptions: Record<string, string> = { read: '读取文本和图片', edit: '精确修改文本文件', write: '创建或覆盖文本文件', bash: '在应用宿主执行 Shell 命令。生成的 Word 文档需排版和审阅后再交付。', web_fetch: '使用应用宿主网络执行搜索或读取网页', generate_image: '使用默认图片模型生成图片', edit_image: '使用默认图片模型修改会话图片' };
const incompatible = ['bash', 'web_fetch'];

export function getToolCatalog(): ToolCatalog {
  return { items: [
    ...[...defaultTools, 'web_fetch'].map(id => ({ id, kind: 'tool' as const, name: id, description: descriptions[id], defaultSelected: defaultTools.includes(id), available: true, unavailableReason: null, incompatibleWith: incompatible.includes(id) ? ['path_decision'] : [] })),
    ...(Object.keys(documentDescriptions) as Array<keyof typeof documentDescriptions>).map(id => {
      const unavailableReason = documentUnavailableReason(id);
      const description = id === 'docx_tool'
        ? '读取和编辑 Word 文档，可生成基础版式初稿。生成的文档需排版和审阅后再交付。'
        : documentDescriptions[id];
      return { id, kind: 'tool' as const, name: id, description, defaultSelected: false, available: unavailableReason === null, unavailableReason, incompatibleWith: [] };
    }),
    { id: 'path_decision', kind: 'path_decision', name: '路径决策', description: '按当前会话范围检查工具访问路径', defaultSelected: false, available: process.platform !== 'win32', unavailableReason: process.platform === 'win32' ? '当前平台未接入路径决策' : null, incompatibleWith: incompatible },
  ] };
}

export function getGuestToolCatalog(): ToolCatalog {
  return { items: guestRuntimeCatalog().items.filter(item => item.kind === 'tool' && (item.id === 'bash' || !item.incompatibleWith.includes('path_decision'))).map(item => ({ ...item, defaultSelected: false })) };
}
export function guestRuntimeCatalog(): ToolCatalog {
  return { items: getToolCatalog().items.filter(item => !isImageTool(item.id)).map(item => item.id === 'bash' ? { ...item, available: guestBashAvailable(), unavailableReason: guestBashAvailable() ? null : '受控bash当前不可用', description: guestBashDescription, incompatibleWith: [] } : item) };
}
export async function prepareToolRun(options: ToolOptions, toolSearch: boolean, roots: () => string[] | { read: string[]; write: string[]; siblingProjects?: string[] }, catalog = getToolCatalog()) {
  validateToolSelection(options, toolSearch, catalog);
  try {
    const scope = roots();
    const dependencies = !Array.isArray(scope) && scope.siblingProjects ? await workspaceDependencyRoots(scope.siblingProjects) : [];
    const read = [...new Set([...(Array.isArray(scope) ? scope : scope.read),...dependencies])];
    const write = Array.isArray(scope) ? undefined : scope.write;
    const decision = options.decisionEnabled ? (await createPathDecision({ allowedRoots: read }, nodePathIdentity)).decide : undefined;
    const checkPath = decision && write ? guestReadPolicy(decision, read, write) : decision;
    const checkWritePath = write && options.decisionEnabled ? (await createPathDecision({ allowedRoots: write }, nodePathIdentity)).decide : undefined;
    return { enabledTools: options.enabledTools, checkPath, checkWritePath, guestBash: Boolean(write && options.enabledTools.includes('bash')) };
  } catch (error) {
    if (error instanceof PathDecisionSetupError) throw new DomainError(error.code, error.description, 409, true);
    throw error;
  }
}
