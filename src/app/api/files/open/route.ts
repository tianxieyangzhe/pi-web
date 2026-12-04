import {adminFileApi} from '@/shared/protocol/admin-file-api.server';
export const runtime='nodejs';
export async function POST(request:Request){return adminFileApi(request,'open');}
