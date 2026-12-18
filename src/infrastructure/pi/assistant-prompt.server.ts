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
export function assistantSections(sections:SystemMessage['sections'],assistant:AssistantConfiguration|null|undefined,applicationXml:string,behavior=''){
 if(assistant?.promptMode==='empty'||assistant?.promptMode==='replace')return {};
 const result:Record<string,string>={};for(const [name,value] of Object.entries(sections??{}))if(value!==null&&name!=='docs'&&name!=='addendum'&&name!=='workspace'&&name!=='project')result[name]=value;
 if(applicationXml)result[applicationXml.startsWith('<workspace ')?'workspace':'project']=applicationXml;
 if(behavior)result.application_instructions=`<application_instructions>\n${behavior}\n</application_instructions>`;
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
