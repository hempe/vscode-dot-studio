import { NodeId } from '../solution/nodeIdService';
import { ProjectChild } from '../../types';
import { grpcReferenceNodes } from '../grpc/grpcNodes';
import { openApiReferenceNodes } from '../openapi/openApiNodes';

/** The references Connected Services lists besides the WCF folders: gRPC, then OpenAPI */
export function referenceNodes(projectPath: string): ProjectChild[] {
    return [...grpcReferenceNodes(projectPath), ...openApiReferenceNodes(projectPath)];
}

/** Children of the Connected Services node of a project without that folder on disk; undefined for other nodes */
export function connectedServicesChildren(node: NodeId): ProjectChild[] | undefined {
    return node.type === 'connectedServices' ? referenceNodes(node.path) : undefined;
}
