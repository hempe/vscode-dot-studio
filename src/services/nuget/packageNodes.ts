import { NodeId, NodeIdService } from '../solution/nodeIdService';
import { ProjectChild } from '../../types';
import { SolutionService } from '../solution/solutionService';
import { activeFrameworkOf } from '../project/projectFramework';
import { chosenFrameworkReferences, packageDependencies, PackageGraph, projectReferenceDependencies, readPackageGraph } from './packageGraph';
import { ProjectPackages } from './centralPackages';
import { ProjectItemsService } from '../project/items/projectItemsService';
import type { ProjectDependency } from '../../core/dependencyNodes';
import type { TreeNodeContributor } from '../solution/treeNodeContributors';
import type { PackageUpdateNotes } from './packageUpdateNotes';

const graphOf = (projectPath: string): PackageGraph | undefined => readPackageGraph(projectPath, activeFrameworkOf(projectPath));

/** Where the newer versions of packages come from (set by the extension; none in tests that don't set it) */
let updateNotes: PackageUpdateNotes | undefined;
export function setPackageUpdateNotes(notes: PackageUpdateNotes | undefined): void {
    updateNotes = notes;
}

/** Nodes for the packages a package depends on */
function dependencyNodes(graph: PackageGraph, projectPath: string, parents: string[], id: string): ProjectChild[] {
    return packageDependencies(graph, id).map(dependency => ({
        type: 'transitivePackage',
        name: `${dependency.id} (${dependency.version})`,
        nodeId: NodeIdService.generateTransitivePackageId(projectPath, [...parents, id], dependency.id, dependency.version),
        hasChildren: packageDependencies(graph, dependency.id).length > 0,
    }));
}

/**
 * What a referenced project brings, as Visual Studio shows it under Dependencies > Projects: its packages (expandable as above), then
 * its project references (expandable in turn). A project already up the chain is left out: references can form a cycle.
 */
function projectDependencyNodes(graph: PackageGraph, projectPath: string, chain: string[]): ProjectChild[] {
    const name = chain[chain.length - 1];
    const { packages, projects } = projectReferenceDependencies(graph, name);
    const inChain = (id: string) => chain.some(link => link.toLowerCase() === id.toLowerCase());
    return [
        ...packages.map(dependency => ({
            type: 'transitivePackage' as const,
            name: `${dependency.id} (${dependency.version})`,
            nodeId: NodeIdService.generateTransitivePackageId(projectPath, chain, dependency.id, dependency.version),
            hasChildren: packageDependencies(graph, dependency.id).length > 0,
        })),
        ...projects.filter(project => !inChain(project)).map(project => ({
            type: 'transitiveProject' as const,
            name: project,
            nodeId: NodeIdService.generateTransitiveProjectId(projectPath, chain, project),
            hasChildren: projectDependencyNodes(graph, projectPath, [...chain, project]).length > 0,
        })),
    ];
}

/**
 * Children of Dependencies > Packages and of the packages in it, like Visual Studio: every package expands
 * to the packages it depends on, with the versions the last restore resolved (`obj/project.assets.json`).
 * Returns undefined for other nodes.
 */
export function packageChildren(node: NodeId): ProjectChild[] | undefined {
    if (node.type === 'dependencyCategory' && node.name === 'packages') {
        const direct = SolutionService.getActiveSolution()?.getProject(node.path)?.getDependenciesByCategory(node) ?? [];
        const graph = graphOf(node.path);
        return direct.map(child => {
            const parsed = NodeIdService.parse(child.nodeId);
            const id = parsed.type === 'dependency' ? parsed.name : child.name;
            const newerVersion = updateNotes?.noteFor(node.path, id);
            return { ...child, hasChildren: !!graph && packageDependencies(graph, id).length > 0, ...(newerVersion ? { newerVersion } : {}) };
        });
    }
    if (node.type === 'dependencyCategory' && node.name === 'projects') {
        const direct = SolutionService.getActiveSolution()?.getProject(node.path)?.getDependenciesByCategory(node) ?? [];
        const graph = graphOf(node.path);
        return direct.map(child => ({ ...child, hasChildren: !!graph && projectDependencyNodes(graph, node.path, [child.name]).length > 0 }));
    }
    if (node.type === 'dependency' && node.category === 'projects') {
        const graph = graphOf(node.path);
        return graph ? projectDependencyNodes(graph, node.path, [node.name]) : [];
    }
    if (node.type === 'transitiveProject') {
        const graph = graphOf(node.path);
        return graph ? projectDependencyNodes(graph, node.path, [...node.parents, node.name]) : [];
    }
    if (node.type === 'dependency' && node.category === 'packages') {
        const graph = graphOf(node.path);
        return graph ? dependencyNodes(graph, node.path, [], node.name) : [];
    }
    if (node.type === 'transitivePackage') {
        const graph = graphOf(node.path);
        return graph ? dependencyNodes(graph, node.path, node.parents, node.name) : [];
    }
    return undefined;
}

/**
 * The project file's references with the packages as MSBuild evaluated them: versions from Directory.Packages.props
 * and VersionOverride, global packages, references from props files. Without an evaluation, the parser's list.
 */
export function withEvaluatedPackages(parsed: readonly ProjectDependency[], packages: ProjectPackages | undefined): ProjectDependency[] {
    if (!packages) {
        return [...parsed];
    }
    return [
        ...packages.references.map(reference => ({
            name: reference.id,
            ...(reference.version ? { version: reference.version } : {}),
            type: 'PackageReference' as const,
            versionSource: reference.source,
            ...(reference.versionFile ? { versionFile: reference.versionFile } : {}),
            ...(reference.inherited ? { inherited: true as const } : {}),
        })),
        ...parsed.filter(dependency => dependency.type !== 'PackageReference'),
    ];
}

/**
 * Dependencies as NuGet sees them: the packages with the versions MSBuild evaluated, the shared frameworks restore recorded for the
 * framework a multi-targeted project shows, and the packages and projects below Packages and Projects (the last restore's graph)
 */
export const packageNodeContributor: TreeNodeContributor = {
    evaluatedDependencies: (projectPath, parsed) => withEvaluatedPackages(parsed, ProjectItemsService.instance.packages(projectPath)),
    frameworkReferences: (projectPath, framework) => chosenFrameworkReferences(readPackageGraph(projectPath, framework), framework),
    children: packageChildren,
};
