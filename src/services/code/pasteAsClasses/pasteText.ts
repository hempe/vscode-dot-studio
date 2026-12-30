import * as fs from 'fs';
import * as path from 'path';

/** The value of the last `<Nullable>` in an MSBuild file (`enable`, `disable`, `annotations`, `warnings`), or undefined */
export function nullableProperty(msbuild: string): string | undefined {
    const values = [...msbuild.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<Nullable(?:\s[^>]*)?>\s*([^<\s]+)\s*<\/Nullable>/gi)];
    return values[values.length - 1]?.[1].toLowerCase();
}

/**
 * Whether `?` annotations are on at the cursor: the last `#nullable enable|disable|restore` (or `... annotations`) before it, else the
 * project's `<Nullable>` (`enable` or `annotations`).
 */
export function nullableAt(textBefore: string, projectNullable: string | undefined): boolean {
    const project = projectNullable === 'enable' || projectNullable === 'annotations';
    const directives = [...textBefore.matchAll(/^[ \t]*#nullable[ \t]+(enable|disable|restore)\b(?:[ \t]+(annotations|warnings))?/gm)];
    const last = directives[directives.length - 1] as RegExpMatchArray | undefined;
    if (!last || last[2] === 'warnings') {
        return project;
    }
    return last[1] === 'restore' ? project : last[1] === 'enable';
}

/** `<Nullable>` of the project a file is in: the nearest project file up from it, else a Directory.Build.props above it */
export async function projectNullable(filePath: string): Promise<string | undefined> {
    let props: string | undefined;
    for (let dir = path.dirname(filePath); ; dir = path.dirname(dir)) {
        const entries = await fs.promises.readdir(dir).catch(() => [] as string[]);
        const project = entries.find(entry => /\.csproj$/i.test(entry));
        if (project) {
            const value = nullableProperty(await fs.promises.readFile(path.join(dir, project), 'utf8').catch(() => ''));
            if (value) {
                return value;
            }
        }
        if (!props && entries.includes('Directory.Build.props')) {
            props = nullableProperty(await fs.promises.readFile(path.join(dir, 'Directory.Build.props'), 'utf8').catch(() => ''));
        }
        if (path.dirname(dir) === dir) {
            return props;
        }
    }
}

/**
 * The generated code (indented with four spaces a level) for the editor: each level in the editor's indentation (`unit`), and every
 * line after the first starting with `indent`, the indentation of the line it is pasted into (the first one goes where the cursor is).
 */
export function indentFor(code: string, indent: string, unit: string, eol: string): string {
    return code.split('\n').map((line, index) => {
        if (!line) {
            return line;
        }
        const leading = /^( {4})*/.exec(line)![0];
        const indented = unit.repeat(leading.length / 4) + line.slice(leading.length);
        return index === 0 ? indented : indent + indented;
    }).join(eol);
}
