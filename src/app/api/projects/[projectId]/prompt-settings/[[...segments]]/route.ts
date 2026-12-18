import {promptSettings} from '@/bootstrap/prompt-settings.server';
import {createPromptSettingsApi} from '@/shared/protocol/prompt-settings-api.server';
export const runtime='nodejs';
const api=createPromptSettingsApi(promptSettings);
type Context={params:Promise<{projectId:string;segments?:string[]}>};
async function handle(request:Request,{params}:Context){const p=await params;return api(request,{kind:'project',id:p.projectId},p.segments??[]);}
export {handle as GET,handle as PUT,handle as POST,handle as DELETE};
