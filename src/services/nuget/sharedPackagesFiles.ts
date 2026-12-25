import * as fs from 'fs';
import { SharedFiles, SharedInput, SharedPlan } from './sharedPackages';
import { ProjectPackages } from './centralPackages';
import { importChain } from './centralPackageFiles';
import { OwnWrites } from '../shared/ownWrites';
import { writeFileRetrying } from '../shared/writeFileRetrying';

/** The files of Move Shared Packages to Directory.Build.props: what it reads, and the all-or-nothing write (no vscode here) */

export const diskFiles: SharedFiles = {
    exists: fs.existsSync,
    read: file => fs.readFileSync(file, 'utf8'),
    chain: importChain,
};

/** The projects' texts with their evaluations; a project whose file cannot be read is left out */
export function collectSharedInput(solutionDir: string, projects: readonly { path: string; packages: ProjectPackages | undefined }[],
    files: SharedFiles = diskFiles, otherProjects: readonly string[] = []): SharedInput {
    const read = projects.flatMap(project => {
        try {
            return [{ path: project.path, content: files.read(project.path), packages: project.packages }];
        } catch {
            return [];
        }
    });
    return { solutionDir, projects: read, files, otherProjects };
}

/**
 * Writes the props files and the project files. All or nothing: when a file cannot be written, the files written
 * before it get their old content back and the new props files are removed. A file another process holds open for a
 * moment (Windows: MSBuild evaluating it) is written once it is free.
 */
export async function writeShared(plan: SharedPlan): Promise<void> {
    const originals: { path: string; content: string }[] = [];
    const created: string[] = [];
    try {
        for (const target of plan.targets) {
            if (target.created) {
                // 'wx': never over a file that appeared since the check
                await fs.promises.writeFile(target.path, target.content, { encoding: 'utf8', flag: 'wx' });
                created.push(target.path);
            } else {
                const content = await fs.promises.readFile(target.path, 'utf8');
                await writeFileRetrying(target.path, target.content);
                originals.push({ path: target.path, content });
            }
            OwnWrites.record(target.path);
        }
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
        for (const file of created) {
            await fs.promises.rm(file, { force: true }).catch(() => undefined);
        }
        throw error;
    }
}
