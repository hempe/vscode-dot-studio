import type { ProjectChild } from '../../types';
import type { NodeId } from './nodeIdService';
import { ProjectContributor, registerProjectContributor } from '../../core/projectContributors';

/**
 * A feature's part of the Solution Explorer's tree: what it adds to a project (core/projectContributors.ts) and the children of its own
 * nodes (Analyzers, Packages, a gRPC Connected Services node...), which the expansion service asks for when one opens. Registered at
 * activation from src/activation/contributions/treeNodes.ts.
 */
export interface TreeNodeContributor extends ProjectContributor {
    /** The children of a node this feature owns; undefined for the nodes of others */
    children?(node: NodeId): ProjectChild[] | undefined | Promise<ProjectChild[] | undefined>;
}

const contributors: TreeNodeContributor[] = [];

/** Adds a feature's contributor to the tree and to the projects; the function returned takes it out again */
export function registerTreeNodeContributor(contributor: TreeNodeContributor): () => void {
    contributors.push(contributor);
    const fromProjects = registerProjectContributor(contributor);
    return () => {
        fromProjects();
        const index = contributors.indexOf(contributor);
        if (index >= 0) {
            contributors.splice(index, 1);
        }
    };
}

/** The children of a node a feature owns, from the first contributor that knows it; undefined for the tree's own nodes */
export async function contributedChildren(node: NodeId): Promise<ProjectChild[] | undefined> {
    for (const contributor of contributors) {
        const children = await contributor.children?.(node);
        if (children) {
            return children;
        }
    }
    return undefined;
}
