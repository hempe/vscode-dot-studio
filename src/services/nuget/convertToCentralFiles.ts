import * as fs from 'fs';
import * as path from 'path';
import { ConversionFile, ConversionInput, ConversionPlan } from './convertToCentral';
import { importChain } from './centralPackageFiles';
import { OwnWrites } from '../shared/ownWrites';
import { writeFileRetrying } from '../shared/writeFileRetrying';

/** The files of Convert to Central Package Management: what it reads, and the all-or-nothing write (no vscode here) */

const PROPS = 'Directory.Packages.props';
const key = (file: string) => path.normalize(file).toLowerCase();

/** The folders from `dir` up to the root of its drive */
function folderChain(dir: string): string[] {
    const folders: string[] = [];
    for (let current = path.resolve(dir); ; current = path.dirname(current)) {
        folders.push(current);
        if (path.dirname(current) === current) {
            return folders;
        }
    }
}

/**
 * What the conversion looks at: the project files, the Directory.Build.props/.targets MSBuild imports into them (the
 * nearest one above each project and what it imports) and the `Directory.Packages.props` files the projects already see.
 * Projects whose file cannot be read (unavailable) are left out.
 */
export function collectConversionInput(solutionPath: string, projectPaths: readonly string[], exists: (file: string) => boolean = fs.existsSync,
    read: (file: string) => string = file => fs.readFileSync(file, 'utf8')): ConversionInput {
    const solutionDir = path.dirname(solutionPath);
    const files: ConversionFile[] = [];
    const existingProps = new Set<string>();
    const nearestProps = (dir: string) => folderChain(dir).map(folder => path.join(folder, PROPS)).find(exists);
    const builds = new Map<string, { path: string; reaches: string[] }>();
    for (const projectPath of projectPaths) {
        let content: string;
        try {
            content = read(projectPath);
        } catch {
            continue;
        }
        files.push({ path: projectPath, content, kind: 'project' });
        const props = nearestProps(path.dirname(projectPath));
        if (props) {
            existingProps.add(props);
        }
        for (const name of ['Directory.Build.props', 'Directory.Build.targets']) {
            const nearest = folderChain(path.dirname(projectPath)).map(folder => path.join(folder, name)).find(exists);
            for (const file of nearest ? importChain(nearest).filter(exists) : []) {
                const entry = builds.get(key(file)) ?? { path: file, reaches: [] };
                entry.reaches.push(projectPath);
                builds.set(key(file), entry);
            }
        }
    }
    const solutionProps = nearestProps(solutionDir);
    if (solutionProps) {
        existingProps.add(solutionProps);
    }
    for (const build of builds.values()) {
        try {
            files.push({ path: build.path, content: read(build.path), kind: 'build', reaches: build.reaches });
        } catch {
            // Not readable: MSBuild would fail on it too
        }
    }
    return { solutionDir, files, existingProps: [...existingProps] };
}

/**
 * Writes the new `Directory.Packages.props` and the edited files. All or nothing: a file that cannot be written gives
 * the files written before it their old content back and removes the new props file. A project file another process holds
 * open for a moment (Windows: MSBuild evaluating it) is written once it is free.
 */
export async function writeConversion(plan: ConversionPlan): Promise<void> {
    const originals: { path: string; content: string }[] = [];
    let propsWritten = false;
    try {
        // 'wx': never over a file that appeared since the check
        await fs.promises.writeFile(plan.propsPath, plan.propsContent, { encoding: 'utf8', flag: 'wx' });
        propsWritten = true;
        OwnWrites.record(plan.propsPath);
        for (const edit of plan.edits) {
            const content = await fs.promises.readFile(edit.path, 'utf8');
            await writeFileRetrying(edit.path, edit.content);
            originals.push({ path: edit.path, content });
            OwnWrites.record(edit.path);
        }
    } catch (error) {
        for (const original of originals) {
            await writeFileRetrying(original.path, original.content).catch(() => undefined);
        }
        if (propsWritten) {
            await fs.promises.rm(plan.propsPath, { force: true }).catch(() => undefined);
        }
        throw error;
    }
}
