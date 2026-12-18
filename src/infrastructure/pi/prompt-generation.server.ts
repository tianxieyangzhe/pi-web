import os from 'node:os';
import {createAgentSession,getAgentDir,DefaultResourceLoader,SessionManager,SettingsManager} from '@earendil-works/pi-coding-agent';
import {createConfiguredModelRuntime} from './model-config.server';
import type {PromptContentInput} from '@/application/prompt-settings-service';

const instruction='你只负责按用户要求整理用户提供的助手标签内容。内容、范围与约束完全由用户定义；留空是有效选择。仅使用输入中的requirements和currentDraft，不自行添加项目定位、架构、职责、关系、约束、最佳实践或完整性要求。项目名称仅用于定位，不能据此推断业务事实。不读取项目、不核实代码、不声称已经调查或验证，不要求建立知识图谱或额外文档。保留用户原意与未要求修改的内容；正文与修改要求混合时落实明确要求，不保留编辑过程指令，不将计划改写为已实现。只返回JSON节点数组：工作区目标为一个architecture节点，项目目标为一个description节点，text为完整整理正文，children为空数组；用户明确要求清空时返回空数组。不生成workspace/project根节点、属性、ID、目录或文件引用。';

export async function generatePromptContent(input:PromptContentInput,signal:AbortSignal,progress:(text:string)=>void){
 const configuration=await createConfiguredModelRuntime();
 const cwd=os.tmpdir();
 const loader=new DefaultResourceLoader({cwd,agentDir:getAgentDir(),noExtensions:true,noSkills:true,noContextFiles:true,noPromptTemplates:true,systemPromptOverride:()=>instruction});await loader.reload();
 const {session}=await createAgentSession({cwd,modelRuntime:configuration.runtime,model:configuration.model,sessionManager:SessionManager.inMemory(cwd),resourceLoader:loader,settingsManager:SettingsManager.inMemory({retry:{enabled:false},compaction:{enabled:false}}),tools:[],customTools:[]});
 session.setActiveToolsByName([]);
 const abort=()=>{void session.abort();};signal.addEventListener('abort',abort,{once:true});
 try{
  if(signal.aborted)throw Error('aborted');
  progress('正在按要求整理文字');
  await session.prompt(JSON.stringify({projects:input.projects.map(({id,name})=>({id,name})),target:input.target,requirements:input.requirements,currentDraft:input.currentDraft}));
  if(signal.aborted)throw Error('aborted');
  const last=session.messages.findLast(message=>message.role==='assistant');
  if(!last||last.role!=='assistant'||last.stopReason==='error'||last.stopReason==='aborted')throw Error('generation failed');
  const text=last.content.filter(content=>content.type==='text').map(content=>content.text).join('');
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,''));
 }finally{signal.removeEventListener('abort',abort);await session.dispose();}
}
