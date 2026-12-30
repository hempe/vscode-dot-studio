import { serviceFolderKind } from './connectedService';
import type { TreeNodeContributor } from '../solution/treeNodeContributors';

/** Marks `Connected Services` and the service reference folders in it for their context menus */
export const connectedServicesContributor: TreeNodeContributor = {
    folderContextValue: (projectDir, folderPath) => serviceFolderKind(projectDir, folderPath),
};
