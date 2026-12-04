import {adminFileApi} from '@/shared/protocol/admin-file-api.server';
export const runtime='nodejs';
export async function GET(request:Request){return adminFileApi(request,'download');}
