import {assertAdminActor} from './user-actor';
import type {Project} from '@/domain/models';
export function createRecentProjectService(prepare:()=>Project){
 return {prepare(){assertAdminActor();return prepare();}};
}
