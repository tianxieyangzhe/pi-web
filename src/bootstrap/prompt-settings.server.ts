import 'server-only';
import {createPromptSettingsService} from '@/application/prompt-settings-service';
import {agentRepository} from '@/infrastructure/database/agent-repository.server';
import {previewAssistantPrompt} from '@/infrastructure/pi/assistant-prompt.server';
import {generatePromptContent} from '@/infrastructure/pi/prompt-generation.server';
import {applicationChanges} from '@/application/application-changes';
const state=globalThis as typeof globalThis & {__promptSettingsService?:ReturnType<typeof createPromptSettingsService>;__promptContentGenerator?:typeof generatePromptContent};
state.__promptContentGenerator=generatePromptContent;
export const promptSettings=state.__promptSettingsService??=createPromptSettingsService({agents:agentRepository,preview:previewAssistantPrompt,generate:(...args)=>state.__promptContentGenerator!(...args),changed(scope,kind){applicationChanges.publish({topic:kind==='settings'?'prompt-settings':'prompt-generations',key:`${scope.kind}:${scope.id}`});if(kind==='settings')applicationChanges.publish({topic:'catalog'});}});
