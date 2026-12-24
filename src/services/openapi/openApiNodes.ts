import { NodeIdService } from '../solution/nodeIdService';
import { ProjectChild } from '../../types';
import { pathKey } from '../project/items/projectItems';
import { ProjectItemsService } from '../project/items/projectItemsService';
import { URL_REFERENCE } from '../../core/contextMenus';
import { openApiLabel } from './openApiReferences';

/**
 * The project's OpenAPI references for Connected Services, one node per document (from the last evaluation), sorted
 * by label. References with a source URL carry a context value for their Update item.
 */
export function openApiReferenceNodes(projectPath: string): ProjectChild[] {
    const seen = new Set<string>();
    return [...(ProjectItemsService.instance.get(projectPath)?.openApi ?? [])]
        .filter(item => !seen.has(pathKey(item.fullPath)) && !!seen.add(pathKey(item.fullPath)))
        .sort((a, b) => openApiLabel(a).localeCompare(openApiLabel(b)))
        .map(item => ({
            type: 'openApiReference',
            name: openApiLabel(item),
            nodeId: NodeIdService.generateOpenApiReferenceId(projectPath, item.fullPath),
            hasChildren: false,
            ...(item.sourceUri ? { contextValue: URL_REFERENCE } : {}),
        }));
}
