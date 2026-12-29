import { DomainError, enumValue, optionalText, requiredText, uniqueStrings } from "@/domain/errors";
import type { Agent, Mcp, McpConfig, Project } from "@/domain/models";
import { currentETag, contentNodes, DEFAULT_ASSISTANT_ID } from "@/domain/assistant";
import { applicationChanges } from './application-changes';
import { assertAdminActor, assertVisibleProject, assertVisibleWorkspace, currentIdentity } from "./user-actor";
import {exactFields} from "./project-session-service";
import type { CatalogDependencies } from "@/application/ports/catalog";
import {RECENT_PROJECT_ID,PLAIN_ASSISTANT_ID} from '@/domain/recent-project';
const resourceStatuses = ["active", "disabled", "archived"] as const;
const projectKinds = ["code", "knowledge", "general"] as const;
const mcpPolicies = ["read_only", "approval", "allow"] as const;
function stringRecord(value: unknown, field: string): Record<string, string> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DomainError("INVALID_INPUT", `${field}必须是对象`, 400, true);
  }
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== "string") {
      throw new DomainError("INVALID_INPUT", `${field}.${key}必须是字符串`, 400, true);
    }
    result[key] = item;
  }
  return result;
}
function parseMcpConfig(value: unknown): McpConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DomainError("INVALID_INPUT", "MCP 配置必须是对象", 400, true);
  }
  const config = value as Record<string, unknown>;
  const kind = enumValue(config.kind, ["built_in", "stdio", "streamable_http"] as const, "config.kind");
  if (kind === "built_in") {
    return {
      kind,
      implementation: "workspace"
    };
  }
  if (kind === "stdio") {
    return {
      kind,
      command: requiredText(config.command, "config.command", "命令"),
      args: uniqueStrings(config.args, "config.args"),
      envSecretRefs: stringRecord(config.envSecretRefs, "config.envSecretRefs")
    };
  }
  const url = requiredText(config.url, "config.url", "URL");
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error();
  } catch {
    throw new DomainError("INVALID_INPUT", "MCP URL 必须是 HTTP(S) URL", 400, true);
  }
  return {
    kind,
    url,
    authSecretRef: optionalText(config.authSecretRef)
  };
}
export function createCatalogService({
  projects: projectRepository,
  mcps: mcpRepository,
  agents: agentRepository,
  normalizeProjectRoot, assertProjectMutable, deletion
}: CatalogDependencies) {
  return {
    listProjects: () => {
      const identity = currentIdentity();
      return projectRepository.list().filter(value => !identity || identity.user.name === 'admin' || identity.user.projectIds.includes(value.id)).map(value=>({...value,isRecent:value.id===RECENT_PROJECT_ID,writeETag:currentETag(value)}));
    },
    presentProject:(value:Project)=>({...value,isRecent:value.id===RECENT_PROJECT_ID,writeETag:currentETag(value)}),
    getProject: (id: string) => { assertVisibleProject(id); return projectRepository.get(id); },
    createProject(body: Record<string, unknown>): Project {
      assertAdminActor();validateProjectBody(body,false);
      return projectRepository.create({
        name: requiredText(body.name, "name", "项目名称"),
        description: optionalText(body.description),
        kind: enumValue(body.kind, projectKinds, "kind", "code"),
        rootPath: normalizeProjectRoot(body.rootPath),
        status: "active"
      });
    },
    updateProject(id: string, body: Record<string, unknown>, expected?:string): Project {
      assertAdminActor();if(id===RECENT_PROJECT_ID)throw new DomainError('PRESET_READ_ONLY','预置项目不能修改',403,true);validateProjectBody(body,true);
      const current = projectRepository.get(id);
      if (!current) throw new DomainError("NOT_FOUND", "项目不存在", 404, true);
      match(current,expected);
      if(body.rootPath!==undefined&&normalizeProjectRoot(body.rootPath)!==current.rootPath&&projectRepository.isInUse(id))throw new DomainError("PROJECT_REFERENCED","已有会话或其他记录引用此项目目录",409,true);
      if(body.status!==undefined&&body.status!==current.status)assertProjectMutable?.(id);
      const updated = projectRepository.update(id, {
        ...(body.name !== undefined ? {
          name: requiredText(body.name, "name", "项目名称")
        } : {}),
        ...(body.description !== undefined ? {
          description: optionalText(body.description)
        } : {}),
        ...(body.kind !== undefined ? {
          kind: enumValue(body.kind, projectKinds, "kind")
        } : {}),
        ...(body.rootPath !== undefined ? {
          rootPath: normalizeProjectRoot(body.rootPath)
        } : {}),
        ...(body.status !== undefined ? {
          status: enumValue(body.status, resourceStatuses, "status")
        } : {})
      },expected);
      if(!updated)throw new DomainError("NOT_FOUND","项目不存在",404,true);return updated;
    },
    deleteProject(id: string, expected?:string): void {
      assertAdminActor();if(id===RECENT_PROJECT_ID)throw new DomainError('PRESET_READ_ONLY','预置项目不能删除',403,true);const current=projectRepository.get(id);if(!current)throw new DomainError("NOT_FOUND","项目不存在",404,true);match(current,expected);
      let sessions:string[]=[];
      const removed=projectRepository.delete(id,expected!,ids=>{
        sessions=ids;
        if(deletion)ids.forEach(sessionId=>deletion.assertIdle(sessionId));
        else assertProjectMutable?.(id);
      });
      if(!removed)throw new DomainError('NOT_FOUND','项目不存在',404,true);
      applicationChanges.removed('projects',id);
      for(const sessionId of sessions)deletion?.forgetDeleted(sessionId);
    },
    listMcps: () => { const identity = currentIdentity(); return identity && identity.user.name !== 'admin' ? [] : mcpRepository.list(); },
    getMcp: (id: string) => { assertAdminActor(); return mcpRepository.get(id); },
    createMcp(body: Record<string, unknown>): Mcp {
      assertAdminActor();
      return mcpRepository.create({
        name: requiredText(body.name, "name", "MCP 名称"),
        description: optionalText(body.description),
        config: parseMcpConfig(body.config),
        accessPolicy: enumValue(body.accessPolicy, mcpPolicies, "accessPolicy", "approval"),
        status: "active"
      });
    },
    updateMcp(id: string, body: Record<string, unknown>): Mcp {
      assertAdminActor();
      const current = mcpRepository.get(id);
      if (!current) throw new DomainError("NOT_FOUND", "MCP 不存在", 404, true);
      return mcpRepository.update(id, {
        ...(body.name !== undefined ? {
          name: requiredText(body.name, "name", "MCP 名称")
        } : {}),
        ...(body.description !== undefined ? {
          description: optionalText(body.description)
        } : {}),
        ...(body.config !== undefined ? {
          config: parseMcpConfig(body.config)
        } : {}),
        ...(body.accessPolicy !== undefined ? {
          accessPolicy: enumValue(body.accessPolicy, mcpPolicies, "accessPolicy")
        } : {}),
        ...(body.status !== undefined ? {
          status: enumValue(body.status, resourceStatuses, "status")
        } : {})
      })!;
    },
    deleteMcp(id: string): void {
      assertAdminActor();
      if (mcpRepository.isInUse(id)) {
        throw new DomainError("RESOURCE_IN_USE", "MCP 正在被工作线使用", 423, true);
      }
      if (!mcpRepository.delete(id)) throw new DomainError("NOT_FOUND", "MCP 不存在", 404, true);
    },
    listAgents: () => agentRepository.list().filter(visible).map(presentAgent),
    listReferenceAgents(context:Record<string,unknown>={}) {
      exactFields(context,['projectId','workspaceId']);
      if(context.workspaceId){assertVisibleWorkspace(String(context.workspaceId));agentRepository.scope({kind:'workspace',workspaceId:String(context.workspaceId),projectIds:null});}else if(context.projectId){assertVisibleProject(String(context.projectId));agentRepository.scope({kind:'project',projectId:String(context.projectId)});}
      return agentRepository.list().filter(agent=>visible(agent)&&agent.status==='active'&&(agent.scope==='builtin'||agent.scope==='general'||agent.source?.kind==='project'&&agent.source.projectId===context.projectId||agent.source?.kind==='workspace'&&agent.source.workspaceId===context.workspaceId)).map(presentAgent);
    },
    presentAgent,
    getAgent(id:string){const agent=agentRepository.get(id);if(agent&&!visible(agent))throw new DomainError('NOT_FOUND','助手不存在',404,true);return agent;},
    createAgent(body:Record<string,unknown>){assertAdminActor();exactFields(body,['name','description','source','promptMode','basePrompt']);const source=body.source==null?null:parseSource(body.source);const promptMode=body.promptMode===undefined?'replace':enumValue(body.promptMode,['inherit','replace'] as const,'promptMode');if(!source&&promptMode!=='replace')throw new DomainError('INVALID_INPUT','通用型助手仅支持完整替换提示词',400,true);const basePrompt=body.basePrompt===undefined&&promptMode==='inherit'?'':body.basePrompt;if(typeof basePrompt!=='string'||basePrompt.includes('\0')||promptMode==='replace'&&!basePrompt.trim()||promptMode==='inherit'&&basePrompt!=='')throw new DomainError('INVALID_INPUT','继承模式正文须为空，替换模式请输入有效的完整系统提示词',400,true);const scope=source?agentRepository.scope(source):null;const name=assistantName(body.name);reserved(name);const value={name,description:description(body.description),scope:source?.kind??'general' as const,source,status:'active' as const,promptMode,basePrompt,workspaceContent:[],projectContents:[],isScopeDefault:false};validateSize(value);return agentRepository.create(value);},
    updateAgent(id:string,body:Record<string,unknown>){assertAdminActor();exactFields(body,['name','description','status','promptMode','basePrompt','projectIds','writeETag']);return agentRepository.atomic(()=>{const current=agentRepository.get(id);if(!current)throw new DomainError('NOT_FOUND','助手不存在',404,true);if(current.scope==='builtin')throw new DomainError('PRESET_READ_ONLY','内置助手不能修改',403,true);match(current,String(body.writeETag??''));const scope=current.source?agentRepository.scope(current.source):null;const next={...current};
      if(body.name!==undefined){next.name=assistantName(body.name);if(current.isScopeDefault&&next.name!==current.name)throw new DomainError('INVALID_INPUT','范围专用助手不能手工改名',400,true);if(!current.isScopeDefault)reserved(next.name);}
      if(body.description!==undefined)next.description=description(body.description);
      if(body.status!==undefined)next.status=enumValue(body.status,['active','disabled'] as const,'status');
      if(body.promptMode!==undefined)next.promptMode=enumValue(body.promptMode,['inherit','replace'] as const,'promptMode');
      if(body.basePrompt!==undefined){if(typeof body.basePrompt!=='string'||body.basePrompt.includes('\0'))throw new DomainError('INVALID_INPUT','基础正文无效',400,true);next.basePrompt=body.basePrompt;}
      if(next.scope==='general'&&next.promptMode!=='replace')throw new DomainError('INVALID_INPUT','通用型助手仅支持完整替换提示词',400,true);if(next.promptMode==='inherit')next.basePrompt='';if(next.promptMode==='replace'&&!next.basePrompt.trim())throw new DomainError('INVALID_INPUT','替换正文不能为空',400,true);
      if(body.projectIds!==undefined){if(next.source?.kind!=='workspace'||next.isScopeDefault)throw new DomainError('INVALID_INPUT','此助手不能修改项目子集',400,true);next.source={...next.source,projectIds:parseProjectIds(body.projectIds)};agentRepository.scope(next.source);next.projectContents=next.projectContents.filter(p=>next.source?.kind==='workspace'&&(next.source.projectIds===null||next.source.projectIds.includes(p.projectId)));}
      validateSize(next);return agentRepository.update(id,next,String(body.writeETag))!;});},
    deleteAgent(id:string,expected?:string){assertAdminActor();const current=agentRepository.get(id);if(!current)throw new DomainError('NOT_FOUND','助手不存在',404,true);if(current.scope==='builtin')throw new DomainError('PRESET_READ_ONLY','内置助手不能删除',403,true);match(current,expected);if(!agentRepository.delete(id,expected!))throw new DomainError('NOT_FOUND','助手不存在',404,true);return {deleted:true as const};}
  };
  function visible(agent:Agent){const identity=currentIdentity();return !identity||identity.user.name==='admin'||agent.scope==='builtin'||agent.scope==='general'||agent.source?.kind==='project'&&identity.user.projectIds.includes(agent.source.projectId)||agent.source?.kind==='workspace'&&identity.user.workspaceIds.includes(agent.source.workspaceId);}
  function presentAgent(value:Agent){return {...value,readOnly:value.scope==='builtin',writeToken:currentETag(value),writeETag:currentETag(value)};}
  function match(value:object,expected?:string){if(!expected)throw new DomainError('PRECONDITION_REQUIRED','缺少If-Match',428,true);if(currentETag(value)!==expected)throw new DomainError('WRITE_CONFLICT','资源已变化，请重新读取',409,true);}
  function validateProjectBody(body:Record<string,unknown>,patch:boolean){
    exactFields(body,patch?['name','description','kind','rootPath','status']:['name','description','kind','rootPath']);
    if(patch&&!Object.keys(body).length)throw new DomainError('INVALID_INPUT','至少提供一个修改字段',400,true);
    if(body.name!==undefined&&(typeof body.name!=='string'||!body.name.trim()||[...body.name.trim()].length>120)||body.description!==undefined&&body.description!==null&&(typeof body.description!=='string'||[...body.description.trim()].length>2000))throw new DomainError('INVALID_INPUT','项目名称或说明无效',400,true);
  }
}

export function assistantName(value:unknown){const name=requiredText(value,'name','助手名称');if([...name].length>120)throw new DomainError('INVALID_INPUT','助手名称过长',400,true);return name;}
export function description(value:unknown){if(value===undefined||value===null)return null;if(typeof value!=='string'||[...value].length>2000)throw new DomainError('INVALID_INPUT','助手说明无效',400,true);return value;}
export function parseProjectIds(value:unknown):string[]|null{if(value===null)return null;if(!Array.isArray(value)||!value.length||value.length>32||value.some(id=>typeof id!=='string'||!id)||new Set(value).size!==value.length)throw new DomainError('INVALID_INPUT','项目子集无效',400,true);return value;}
export function parseSource(value:unknown):import('@/domain/assistant').AssistantSource{if(!value||typeof value!=='object'||Array.isArray(value))throw new DomainError('INVALID_INPUT','请选择所属范围',400,true);const v=value as Record<string,unknown>;if(v.kind==='project'){exactFields(v,['kind','projectId']);return {kind:'project',projectId:requiredText(v.projectId,'projectId','项目')};}if(v.kind==='workspace'){exactFields(v,['kind','workspaceId','projectIds']);return {kind:'workspace',workspaceId:requiredText(v.workspaceId,'workspaceId','工作区'),projectIds:v.projectIds===undefined?null:parseProjectIds(v.projectIds)};}throw new DomainError('INVALID_INPUT','请选择有效范围',400,true);}
function reserved(name:string){if(['默认','素白'].includes(name))throw new DomainError('INVALID_INPUT','该名称由内置助手保留',400,true);}
export function validateSize(value:Pick<Agent,'basePrompt'|'workspaceContent'|'projectContents'>){if(Buffer.byteLength(value.basePrompt)+Buffer.byteLength(JSON.stringify(value.workspaceContent))+Buffer.byteLength(JSON.stringify(value.projectContents))>262144)throw new DomainError('PROMPT_CONTENT_TOO_LARGE','助手内容超过256KiB',413,true);}
