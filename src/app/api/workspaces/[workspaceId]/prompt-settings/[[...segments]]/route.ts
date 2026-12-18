import {promptSettings} from '@/bootstrap/prompt-settings.server';
import {createPromptSettingsApi} from '@/shared/protocol/prompt-settings-api.server';
export const runtime='nodejs';
const api=createPromptSettingsApi(promptSettings);
type Context={params:Promise<{workspaceId:string;segments?:string[]}>};
async function handle(request:Request,{params}:Context){const p=await params;return api(request,{kind:'workspace',id:p.workspaceId},p.segments??[]);}
export {handle as GET,handle as PUT,handle as POST,handle as DELETE};
