import * as path from 'path';
import { propertyDefinitions } from '../../nuget/centralPackageEdits';
import { importsIn } from '../../nuget/centralPackageFiles';

/** A definition of the property in an imported file */
export interface Definition {
    readonly file: string;
    /** 0-based line of the element */
    readonly line: number;
    readonly value: string;
    readonly conditional: boolean;
}

export interface Origins {
    /** The definition MSBuild ends up with before the project file (Directory.Build.props and its imports); an unconditional one wins over conditional ones */
    readonly imported?: Definition;
    /** An unconditional definition after the project file (Directory.Build.targets and its imports), outside targets and not built on `$(Tag)`: it overrides the project's own */
    readonly later?: Definition;
}

/** The files MSBuild imports around the project: `props` before it (Directory.Build.props), `targets` after it (Directory.Build.targets) */
export interface BuildFiles {
    readonly props?: string;
    readonly targets?: string;
}

const lineAt = (content: string, index: number) => content.slice(0, index).split('\n').length - 1;

/**
 * The definitions of `tag` in the order MSBuild evaluates them: `root` in text order, each imported file's definitions
 * in place of its `<Import>` (a file imported a second time is skipped, as MSBuild does).
 */
function definitionsFrom(root: string | undefined, tag: string, read: (file: string) => string | undefined, exists: (file: string) => boolean): Definition[] {
    const found: Definition[] = [];
    const visited = new Set<string>();
    const visit = (file: string) => {
        const normalized = path.normalize(file);
        if (visited.has(normalized)) {
            return;
        }
        visited.add(normalized);
        const content = read(normalized);
        if (content === undefined) {
            return;
        }
        const steps: { index: number; run: () => void }[] = [
            ...propertyDefinitions(content, tag).map(definition => {
                const elementStart = content.lastIndexOf('<', definition.valueStart - 1);
                const entry = { file: normalized, line: lineAt(content, elementStart), value: definition.value, conditional: definition.conditional };
                return { index: elementStart, run: () => { found.push(entry); } };
            }),
            ...importsIn(normalized, content, exists).map(imported => ({ index: imported.index, run: () => visit(imported.path) })),
        ];
        steps.sort((a, b) => a.index - b.index).forEach(step => step.run());
    };
    if (root) {
        visit(root);
    }
    return found;
}

/**
 * Where `tag` is defined in the files imported around the project; files are read through `read` (undefined: missing
 * or unreadable), `exists` answers `GetPathOfFileAbove` (by default: `read` has the file)
 */
export function findOrigins(tag: string, files: BuildFiles, read: (file: string) => string | undefined, exists: (file: string) => boolean = file => read(file) !== undefined): Origins {
    const before = definitionsFrom(files.props, tag, read, exists);
    // A definition that builds on the value so far (`<NoWarn>$(NoWarn);CS1591</NoWarn>`) keeps the project's own;
    // definitions inside a <Target> run at build time and are not found at all (propertyDefinitions skips targets)
    const selfReference = new RegExp(`\\$\\(\\s*${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\)`, 'i');
    const after = definitionsFrom(files.targets, tag, read, exists).filter(definition => !definition.conditional && !selfReference.test(definition.value));
    const imported = before.filter(definition => !definition.conditional).pop() ?? before.pop();
    const later = after.pop();
    return { ...(imported ? { imported } : {}), ...(later ? { later } : {}) };
}

/** MSBuild's own rule (Microsoft.Common.props): the first Directory.Build.props from the project's folder up */
export function nearestBuildProps(projectPath: string, exists: (file: string) => boolean): string | undefined {
    let dir = path.dirname(path.resolve(projectPath));
    for (;;) {
        const candidate = path.join(dir, 'Directory.Build.props');
        if (exists(candidate)) {
            return candidate;
        }
        const parent = path.dirname(dir);
        if (parent === dir) {
            return undefined;
        }
        dir = parent;
    }
}
