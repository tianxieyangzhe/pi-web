import type {Agent,Mcp,Project} from '@/domain/models';
import type {AssistantSource} from '@/domain/assistant';
export interface ProjectRepositoryPort {
 list():Project[];get(id:string):Project|null;
 create(input:Omit<Project,'id'|'createdAt'|'updatedAt'>):Project;
 update(id:string,patch:Partial<Omit<Project,'id'|'createdAt'|'updatedAt'>>,expected?:string):Project|null;
 delete(id:string,expected:string,check:(ids:string[])=>void):boolean;isInUse(id:string):boolean;
}
export interface McpRepositoryPort {
 list():Mcp[];get(id:string):Mcp|null;
 create(input:Omit<Mcp,'id'|'createdAt'|'updatedAt'>):Mcp;
 update(id:string,patch:Partial<Omit<Mcp,'id'|'createdAt'|'updatedAt'>>):Mcp|null;
 delete(id:string):boolean;isInUse(id:string):boolean;
}
export type AgentWrite=Omit<Agent,'id'|'createdAt'|'updatedAt'>;
export type AssistantScope={name:string;projects:Array<{id:string;name:string;rootPath:string}>};
export interface AgentRepositoryPort {
 list():Agent[];get(id:string):Agent|null;
 scope(source:AssistantSource):AssistantScope;
 create(input:AgentWrite):Agent;
 update(id:string,patch:Partial<AgentWrite>,expected:string):Agent|null;
 delete(id:string,expected:string):boolean;
 isInUse(id:string):boolean;
 atomic<T>(work:()=>T):T;
}
export type CatalogDependencies={projects:ProjectRepositoryPort;mcps:McpRepositoryPort;agents:AgentRepositoryPort;normalizeProjectRoot(value:unknown):string;assertProjectMutable?:(id:string)=>void; deletion?:{assertIdle(id:string):void;forgetDeleted(id:string):void}};
