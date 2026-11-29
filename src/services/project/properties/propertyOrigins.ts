import * as path from 'path';
import { propertyDefinitions } from '../../nuget/centralPackageEdits';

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
    /** An unconditional definition after the project file (Directory.Build.targets and its imports): it overrides the project's own */
    readonly later?: Definition;
}

/** The files MSBuild reads around the project: `props` before it, `targets` after it, each in import order */
export interface ImportChains {
    readonly props: readonly string[];
    readonly targets: readonly string[];
}

const lineAt = (content: string, index: number) => content.slice(0, index).split('\n').length - 1;

function definitionsIn(files: readonly string[], tag: string, read: (file: string) => string | undefined): Definition[] {
    const found: Definition[] = [];
    for (const file of files) {
        const content = read(file);
        if (content === undefined) {
            continue;
        }
        for (const definition of propertyDefinitions(content, tag)) {
            const elementStart = content.lastIndexOf('<', definition.valueStart - 1);
            found.push({ file, line: lineAt(content, elementStart), value: definition.value, conditional: definition.conditional });
        }
    }
    return found;
}

/** Where `tag` is defined in the import chains; files are read through `read` (undefined: missing or unreadable) */
export function findOrigins(tag: string, chains: ImportChains, read: (file: string) => string | undefined): Origins {
    const before = definitionsIn(chains.props, tag, read);
    const after = definitionsIn(chains.targets, tag, read).filter(definition => !definition.conditional);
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
