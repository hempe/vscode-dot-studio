import * as path from 'path';
import { NodeId, NodeIdService } from '../solution/nodeIdService';
import { ProjectChild } from '../../types';
import { grpcReferenceNodes } from '../grpc/grpcNodes';
import { openApiReferenceNodes } from '../openapi/openApiNodes';
import { CONNECTED_SERVICES } from './connectedService';
import type { TreeNodeContributor } from '../solution/treeNodeContributors';

/** The references Connected Services lists besides the WCF folders: gRPC, then OpenAPI */
export function referenceNodes(projectPath: string): ProjectChild[] {
    return [...grpcReferenceNodes(projectPath), ...openApiReferenceNodes(projectPath)];
}

/** Children of the Connected Services node of a project without that folder on disk; undefined for other nodes */
export function connectedServicesChildren(node: NodeId): ProjectChild[] | undefined {
    return node.type === 'connectedServices' ? referenceNodes(node.path) : undefined;
}

/**
 * gRPC and OpenAPI references under Connected Services: Visual Studio's node at the top of a project without that folder on disk, else
 * after the service reference folders in the folder
 */
export const referenceNodeContributor: TreeNodeContributor = {
    rootNodes: (projectPath, shown) => {
        const folder = NodeIdService.generateFolderId(path.join(path.dirname(projectPath), CONNECTED_SERVICES));
        return !shown.some(item => item.nodeId === folder) && referenceNodes(projectPath).length > 0
            ? [{ type: 'connectedServices', name: CONNECTED_SERVICES, nodeId: NodeIdService.generateConnectedServicesId(projectPath), hasChildren: true }]
            : [];
    },
    folderNodes: (projectPath, _folderPath, contextValue) => contextValue === 'connectedServices' ? referenceNodes(projectPath) : [],
    children: connectedServicesChildren,
};
