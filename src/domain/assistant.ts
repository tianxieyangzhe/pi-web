import {createHash} from 'node:crypto';
import {canonical} from './project-operations';
import {DomainError} from './errors';
import type {Agent,AssistantConfiguration,Project} from './models';
export type AssistantSource={kind:'project';projectId:string}|{kind:'workspace';workspaceId:string;projectIds:string[]|null};
export type ContentNode={tag:'architecture'|'relationships'|'description'|'responsibilities'|'constraints'|'instructions';text:string;children:ContentNode[]};
export const DEFAULT_ASSISTANT_ID='agent_default';
export const PLAIN_ASSISTANT_ID='agent_plain';
export const xmlText=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
export function currentETag(value:object){return '"'+createHash('sha256').update(canonical(value)).digest('hex')+'"';}
export function contentNodes(value:unknown,limit=32768,depth=0):ContentNode[]{
 if(!Array.isArray(value)||depth>3)throw new DomainError('INVALID_INPUT','标签内容必须是有效节点数组',400,true);
 const tags=new Set<string>();const nodes:ContentNode[]=[];
 for(const raw of value){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!['tag','text','children'].includes(k))||!['architecture','relationships','description','responsibilities','constraints','instructions'].includes(raw.tag)||typeof raw.text!=='string'||raw.text.includes('\0')||!Array.isArray(raw.children)||raw.text&&raw.children.length||tags.has(raw.tag))throw new DomainError('INVALID_INPUT','标签内容、层级或重复标签无效',400,true);
  tags.add(raw.tag);
  if(depth&&raw.tag==='architecture'||raw.children.length&&(raw.tag!=='architecture'||raw.children.some((n:ContentNode)=>!['description','relationships'].includes(n?.tag))))throw new DomainError('INVALID_INPUT','标签层级无效',400,true);
  const children=contentNodes(raw.children,limit,depth+1);
  if(raw.text.trim()||children.length)nodes.push({tag:raw.tag,text:raw.text,children});
 }
 if(Buffer.byteLength(JSON.stringify(nodes))>limit)throw new DomainError('PROMPT_CONTENT_TOO_LARGE','标签内容超过容量上限',413,true);
 return nodes;
}
export const renderNodes=(nodes:ContentNode[]):string=>nodes.map(n=>`<${n.tag}>${n.children.length?renderNodes(n.children):xmlText(n.text)}</${n.tag}>`).join('\n');
export function currentConfiguration(agent:Agent):AssistantConfiguration{return {agentId:agent.id,name:agent.name,description:agent.description,promptMode:agent.promptMode,basePrompt:agent.basePrompt,scope:agent.scope,source:agent.source,workspaceContent:agent.workspaceContent,projectContents:agent.projectContents};}
export function requireProjectAssistant(agent:Agent|null,_kind:'project',ownerId:string):AssistantConfiguration{
 if(!agent||agent.status!=='active')throw new DomainError('ASSISTANT_UNAVAILABLE','助手不可用或已停用',409,true);
 if(agent.scope!=='builtin'&&agent.scope!=='general'&&(agent.source?.kind!=='project'||agent.source.projectId!==ownerId))throw new DomainError('SCOPE_MISMATCH','助手不属于当前项目',409,true);
 return currentConfiguration(agent);
}
export function applicationPrompt(assistant:AssistantConfiguration,projects:Array<Pick<Project,'id'|'name'|'rootPath'>>,primaryProjectId:string,workspaceName?:string){
 if(assistant.promptMode==='empty')return '';
 const visible=assistant.source?.kind==='workspace'&&assistant.source.projectIds!==null?projects.filter(p=>assistant.source?.kind==='workspace'&&assistant.source.projectIds!.includes(p.id)):projects;
 const primary=visible.find(p=>p.id===primaryProjectId);if(!primary)throw new DomainError('PRIMARY_PROJECT_OUTSIDE_SCOPE','主项目不在助手范围内',409,true);
 if(assistant.promptMode==='replace')return '';
 const body=visible.map(p=>{const nodes=assistant.projectContents.find(c=>c.projectId===p.id)?.content??[];return `<project name="${xmlText(p.name)}" directory="${xmlText(p.rootPath)}"${workspaceName===undefined?'':` role="${p.id===primaryProjectId?'primary':'secondary'}"`}${nodes.length?`>\n${renderNodes(nodes)}\n</project>`:' />'}`;}).join('\n');
 const result=workspaceName===undefined?body:`<workspace name="${xmlText(workspaceName)}" cwd="${xmlText(primary.rootPath)}">\n${assistant.workspaceContent.length?renderNodes(assistant.workspaceContent)+'\n':''}${body}\n</workspace>`;
 if(Buffer.byteLength(result)>1048576)throw new DomainError('PROMPT_CONTENT_TOO_LARGE','完整目录上下文超过容量上限',413,true);
 return result;
}
