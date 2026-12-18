import { createHash } from "node:crypto";
import { DomainError } from "./errors";
import type { JsonObject, SessionState } from "./models";

export type WorkspaceProject = { id: string; workspaceId: string; rootPath: string; name: string };
export type WorkspaceRecord = { id: string; name: string; defaultProjectId: string; projects: WorkspaceProject[]; createdAt: string; updatedAt: string; writeETag: string };
export type WorkspaceSession = { id: string; workspaceId: string; defaultProjectId: string; purpose: string; nativeRef: JsonObject | null; createdAt: string; endedAt: string | null };
export type WorkspaceSessionDTO = Omit<WorkspaceSession, "nativeRef"|"endedAt"> & import("./session-preview").SessionPreview & {archived:boolean;organizationETag:string;lastOpenedAt:string|null; status:"open"|"closed"; allowedActions: string[] };
export type WorkspaceConfiguration = { name: string; projects: Array<{ id?: string; rootPath: string }> };
export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const workspaceETag = (value: unknown) => `"${digest(value)}"`;
export function exactKeys(body: Record<string, unknown>, keys: string[]) {
  if (Object.keys(body).some(key => !keys.includes(key))) throw new DomainError("INVALID_INPUT", "请求包含未支持字段", 400, true);
}
export function parseWorkspaceConfiguration(body: Record<string, unknown>): WorkspaceConfiguration {
  exactKeys(body, ["name", "projects"]);
  if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 120 || !Array.isArray(body.projects) || body.projects.length < 1 || body.projects.length > 32) throw new DomainError("INVALID_INPUT", "请填写工作区名称并添加 1 至 32 个项目", 400, true);
  const projects = body.projects.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new DomainError("INVALID_INPUT", "项目格式不正确", 400, true);
    exactKeys(item, ["id", "rootPath"]);
    if (typeof item.rootPath !== "string" || !item.rootPath || item.rootPath.length > 4096 || item.id !== undefined && (typeof item.id !== "string" || !item.id)) throw new DomainError("INVALID_INPUT", "请选择项目目录", 400, true);
    return { ...(item.id ? { id: item.id as string } : {}), rootPath: item.rootPath };
  });
  const ids = projects.flatMap(p => p.id ? [p.id] : []);
  if (new Set(ids).size !== ids.length) throw new DomainError("INVALID_INPUT", "项目身份重复", 400, true);
  return { name: body.name.trim(), projects };
}
export function workspacePrompt(workspace: WorkspaceRecord, defaultProjectId: string, visibleProjects:WorkspaceProject[]=workspace.projects) {
  const project=workspace.projects.find(item=>item.id===defaultProjectId);
  if(!project)throw new DomainError("START_PROJECT_UNAVAILABLE","默认项目不属于当前工作区",409,true);
  if(!visibleProjects.some(item=>item.id===project.id))throw new DomainError("PRIMARY_PROJECT_OUTSIDE_SCOPE","主项目不在助手范围内",409,true);
  const xml=(value:string)=>value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[char]!);
  const content=[
    `<workspace name="${xml(workspace.name)}" cwd="${xml(project.rootPath)}">`,
    ...visibleProjects.map(item=>`  <project name="${xml(item.name)}" directory="${xml(item.rootPath)}" role="${item.id===defaultProjectId?'primary':'secondary'}" />`),
    '</workspace>',
  ].join('\n');
  if(Buffer.byteLength(content)>1048576)throw new DomainError("WORKSPACE_CONTEXT_TOO_LARGE","工作区项目信息超过上下文容量",413,true);
  return content;
}
