import {requestScopeInstructions} from '@/domain/execution-operation';
import {findPackageJSON} from 'node:module';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {getCurrentSystemMessage,getSystemMessageText,type SystemMessage} from '@earendil-works/pi-ai';
import {createReadToolDefinition,createBashToolDefinition,createEditToolDefinition,createWriteToolDefinition,type BuildSystemPromptOptions} from '@earendil-works/pi-coding-agent';
import type {AssistantConfiguration} from '@/domain/models';
import {DomainError} from '@/domain/errors';
let sdkBuilder:Promise<(options:BuildSystemPromptOptions)=>Record<string,string>>|undefined;
async function builder(){return sdkBuilder??= (async()=>{try{
 const packageFile=findPackageJSON('@earendil-works/pi-coding-agent',pathToFileURL(path.join(process.cwd(),'package.json')).href);
 if(!packageFile)throw Error();
 const importSdk=new Function('specifier','return import(specifier)') as (specifier:string)=>Promise<{buildSystemPromptSections?:unknown}>;
 const module=await importSdk(pathToFileURL(path.join(path.dirname(packageFile),'dist/core/system-prompt.js')).href);
 if(typeof module.buildSystemPromptSections!=='function')throw Error();return module.buildSystemPromptSections as (options:BuildSystemPromptOptions)=>Record<string,string>;
 }catch{throw new DomainError('ASSISTANT_CONFIGURATION_ERROR','当前SDK不支持提示词分区适配，请核对SDK升级',503,true);}})();}
const responseInstructions = `回复规范
- 默认简洁作答，直接给出结论，避免复述、重复总结及客套话。
- 保留关键事实、风险及未完成事项，不影响任务执行深度和交付成果的完整性。`;

const fileReferenceInstructions = `文件引用
- 已确认存在的本地文件使用 Markdown 链接，格式为 [文件名](真实绝对路径)。
- 正文、表格、列表和标题均遵循此规则。
- 显示名称可简写，链接目标保留完整路径，空格编码为 %20。
- 待建、建议命名、示例或尚未确认存在的文件只用普通文本或行内代码，不生成链接。

路径定位
- 以本轮成功读取、写入或编辑的实际路径为准，不猜测路径。
- 相对路径以工具执行目录为起点解析。
- 跨项目文件须使用实际所属项目的绝对路径，不拼接到工作区默认项目下。`;

export function assistantSections(sections:SystemMessage['sections'],assistant:AssistantConfiguration|null|undefined,applicationXml:string,behavior=''){
 if(assistant?.promptMode==='empty'||assistant?.promptMode==='replace')return {};
 const result:Record<string,string>={};for(const [name,value] of Object.entries(sections??{}))if(value!==null&&name!=='docs'&&name!=='addendum'&&name!=='workspace'&&name!=='project')result[name]=value;
 if(applicationXml)result[applicationXml.startsWith('<workspace ')?'workspace':'project']=applicationXml;
 const instructions = [behavior, responseInstructions, fileReferenceInstructions].filter(Boolean).join('\n\n');
 result.application_instructions=`<application_instructions>\n${instructions}\n</application_instructions>`;
 return result;
}
export function projectAssistantMessages<T extends {role:string}>(messages:T[],assistant:AssistantConfiguration|null|undefined,applicationXml:string,behavior=''):T[]{
 const current=getCurrentSystemMessage(messages as Parameters<typeof getCurrentSystemMessage>[0]);
 if(!current)throw new DomainError('ASSISTANT_CONFIGURATION_ERROR','SDK未提供结构化系统状态',503,true);
 const head={...current,content:assistant?.promptMode==='replace'?assistant.basePrompt:'',sections:assistantSections(current.sections,assistant,applicationXml,behavior)};
 return [head as unknown as T,...messages.filter(m=>m.role!=='system')];
}
export async function createAssistantPromptReader(){
 const build=await builder();
 return (options:BuildSystemPromptOptions,assistant:AssistantConfiguration|null|undefined,applicationXml:string,behavior='')=>getSystemMessageText({role:'system',timestamp:0,content:assistant?.promptMode==='replace'?assistant.basePrompt:'',sections:assistantSections(build(options),assistant,applicationXml,behavior)});
}
export function effectiveAssistantPrompt(messages:Parameters<typeof getCurrentSystemMessage>[0],assistant:AssistantConfiguration|null|undefined,applicationXml:string,behavior='',fallback?:()=>string){
 const current=getCurrentSystemMessage(messages);if(!current)return fallback?.()??'';
 return getSystemMessageText({...current,content:assistant?.promptMode==='replace'?assistant.basePrompt:'',sections:assistantSections(current.sections,assistant,applicationXml,behavior)});
}
export async function previewAssistantPrompt(assistant:AssistantConfiguration,cwd:string,applicationXml:string){
 const definitions=[createReadToolDefinition(cwd),createBashToolDefinition(cwd),createEditToolDefinition(cwd),createWriteToolDefinition(cwd)];
 const options:BuildSystemPromptOptions={cwd,selectedTools:definitions.map(t=>t.name),toolSnippets:Object.fromEntries(definitions.map(t=>[t.name,t.promptSnippet??t.description])),toolGuidelines:Object.fromEntries(definitions.map(t=>[t.name,t.promptGuidelines??[]]))};
 const native=await (await builder())(options);
 return getSystemMessageText({role:'system',timestamp:0,content:assistant.promptMode==='replace'?assistant.basePrompt:'',sections:assistantSections(native,assistant,applicationXml,requestScopeInstructions)});
}
