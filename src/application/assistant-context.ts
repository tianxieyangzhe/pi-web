import {DomainError} from '@/domain/errors';
import {applicationPrompt} from '@/domain/assistant';
import type {AssistantConfiguration,Project} from '@/domain/models';
import type {WorkspaceRecord} from '@/domain/workspace';
export function projectAssistantContext(assistant:AssistantConfiguration|null,project:Project){
 if(!assistant)return undefined;
 if(assistant.scope!=='builtin'&&assistant.scope!=='general'&&(assistant.source?.kind!=='project'||assistant.source.projectId!==project.id))throw new DomainError('SCOPE_MISMATCH','助手不属于当前项目',409,true);
 const prompt=applicationPrompt(assistant,[project],project.id);return {key:JSON.stringify([assistant,project.id,project.name,project.rootPath]),prompt};
}
export function workspaceAssistantContext(assistant:AssistantConfiguration|null,workspace:WorkspaceRecord,primaryProjectId:string,_findProject:(id:string)=>Project|null){
 if(!assistant)return undefined;
 if(assistant.scope!=='builtin'&&assistant.scope!=='general'&&(assistant.source?.kind!=='workspace'||assistant.source.workspaceId!==workspace.id))throw new DomainError('SCOPE_MISMATCH','助手不属于当前工作区',409,true);
 const source=assistant.source;const projects=source?.kind==='workspace'&&source.projectIds!==null?workspace.projects.filter(p=>source.projectIds!.includes(p.id)):workspace.projects;
 const prompt=applicationPrompt(assistant,projects,primaryProjectId,workspace.name);return {key:JSON.stringify([assistant,workspace.name,primaryProjectId,projects]),prompt,projects};
}
