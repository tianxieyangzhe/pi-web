import {createAdminFileService} from '@/application/admin-file-service';
import {adminFiles} from '@/infrastructure/projects/admin-files.server';
export const adminFileService=createAdminFileService(adminFiles);
