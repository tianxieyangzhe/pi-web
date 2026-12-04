import {createRecentProjectService} from '@/application/recent-project-service';
import {prepareRecentProject} from '@/infrastructure/database/recent-project.server';
import {database,assertSchemaCompatible} from '@/infrastructure/database/database.server';
import {applicationConfigRoot} from '@/infrastructure/application-config-root';
import {projectRepository} from '@/infrastructure/database/project-repository.server';
import {services} from './composition-root.server';
import {RECENT_PROJECT_ID} from '@/domain/recent-project';
import {applicationChanges} from '@/application/application-changes';
export const recentProjectService=createRecentProjectService(()=>{
 prepareRecentProject(database,applicationConfigRoot,assertSchemaCompatible);
 applicationChanges.publish({topic:'catalog'});
 return services.catalog.presentProject(projectRepository.get(RECENT_PROJECT_ID)!);
});
