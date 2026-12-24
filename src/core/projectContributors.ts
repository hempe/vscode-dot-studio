import type { ProjectChild } from '../types';
import type { ProjectDependency } from './dependencyNodes';

/**
 * What the features add to a project (architecture plan step 8): the model in `Project.ts` keeps what MSBuild says (items, references,
 * properties, frameworks) and asks the registered contributors for the rest: the marks of a test project or one that can get Aspire
 * orchestration, the packages as evaluated, the shared frameworks restore chose, the Connected Services node and folders. The features
 * register their contributors at activation (src/activation/contributions/treeNodes.ts, through services/solution/treeNodeContributors.ts,
 * which also asks them for the children of their own nodes); without one, a project shows what its project file says.
 */

/** A project file as a contributor reads it at each parse */
export interface ProjectFileText {
    readonly projectPath: string;
    /** The project file */
    readonly projectXml: string;
    /** The project file and the Directory.Build.props / .targets files above it (parsers/buildProps.ts) */
    readonly withBuildProps: string;
}

/** Marks of a project that the tree, the menus and the startup choices read */
export interface ProjectMarks {
    /** A test project: cannot be the startup project, gets the test icon and Run Tests */
    readonly isTestProject?: boolean;
    /** Add > .NET Aspire Orchestrator Support */
    readonly canAddAspireOrchestration?: boolean;
}

/** The marks a contributor reads from the text, and maybe a later answer (MSBuild's) that replaces them */
export interface ContributedMarks {
    readonly marks: ProjectMarks;
    readonly confirmed?: Promise<ProjectMarks>;
}

export interface ProjectContributor {
    /** Marks from the project file's text, read at each parse */
    marks?(file: ProjectFileText): ContributedMarks;
    /** The references with what MSBuild evaluated (package versions); undefined leaves the parsed ones */
    evaluatedDependencies?(projectPath: string, parsed: readonly ProjectDependency[]): ProjectDependency[] | undefined;
    /** The shared frameworks of one framework of a multi-targeted project (Dependencies > Frameworks); undefined when not known */
    frameworkReferences?(projectPath: string, framework: string): string[] | undefined;
    /** The context value of a folder of the project (its menu), undefined for an ordinary folder */
    folderContextValue?(projectDir: string, folderPath: string): string | undefined;
    /** Nodes at the top of the project, before what it `shown` already */
    rootNodes?(projectPath: string, shown: readonly ProjectChild[]): ProjectChild[];
    /** Nodes after the files and folders of a folder; `contextValue` is the folder's (folderContextValue) */
    folderNodes?(projectPath: string, folderPath: string, contextValue: string | undefined): ProjectChild[];
}

const contributors: ProjectContributor[] = [];

/** Adds a contributor; the function returned takes it out again */
export function registerProjectContributor(contributor: ProjectContributor): () => void {
    contributors.push(contributor);
    return () => {
        const index = contributors.indexOf(contributor);
        if (index >= 0) {
            contributors.splice(index, 1);
        }
    };
}

/** The registered contributors, in the order they were registered */
export function projectContributors(): readonly ProjectContributor[] {
    return contributors;
}

/** The first answer a contributor gives (in registration order) */
export function firstContributed<T>(ask: (contributor: ProjectContributor) => T | undefined): T | undefined {
    for (const contributor of contributors) {
        const answer = ask(contributor);
        if (answer !== undefined) {
            return answer;
        }
    }
    return undefined;
}
