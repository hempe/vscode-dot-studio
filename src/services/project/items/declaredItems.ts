import * as fs from 'fs';
import * as path from 'path';
import { minimatch } from 'minimatch';
import { HARD_SKIP_DIRECTORIES } from '../../../core/constants';
import { ProjectItems } from './projectItems';

/** Item types that name no file of the project */
const NOT_FILES = new Set([
    'ProjectReference', 'PackageReference', 'PackageVersion', 'Reference', 'COMReference', 'FrameworkReference', 'ProjectConfiguration',
    'ProjectCapability', 'Folder', 'Service', 'BootstrapperPackage', 'WCFMetadata', 'WCFMetadataStorage', 'Analyzer', 'Using',
    'InternalsVisibleTo', 'AssemblyAttribute', 'ProjectTypeGuids', 'SupportedPlatform', 'Watch', 'ArtifactReference', 'SqlCmdVariable',
]);

/** The most files a wildcard item reads; a pattern such as `**` in a big folder stops there */
const MAX_WILDCARD_FILES = 5000;

interface DeclaredEntry {
    readonly fullPath: string;
    readonly virtualPath: string;
    readonly itemType: string;
    readonly linked: boolean;
}

/**
 * What a project file itself lists, for a project MSBuild cannot read here that is not a .NET project: its items (any item type
 * that names files), the items of the `.projitems` it imports (a shared project's files), and for Docker Compose its compose
 * files and `.dockerignore`, as Visual Studio shows them. The tree shows these instead of every file around the project file:
 * Visual Studio's docker-compose.dcproj sits next to the .sln, its folder is the repository root.
 */
export async function declaredItems(projectPath: string): Promise<ProjectItems> {
    const projectDir = path.dirname(projectPath);
    const entries: DeclaredEntry[] = [];
    await readItems(projectPath, projectDir, entries, 0);
    if (/\.dcproj$/i.test(projectPath)) {
        const names = await fs.promises.readdir(projectDir).catch(() => [] as string[]);
        for (const name of names.filter(name => /^docker-compose.*\.ya?ml$/i.test(name) || name === '.dockerignore')) {
            entries.push({ fullPath: path.join(projectDir, name), virtualPath: path.join(projectDir, name), itemType: 'None', linked: false });
        }
    }
    return new ProjectItems(projectDir, entries);
}

async function readItems(file: string, projectDir: string, entries: DeclaredEntry[], depth: number): Promise<void> {
    const xml = (await fs.promises.readFile(file, 'utf8').catch(() => '')).replace(/<!--[\s\S]*?-->/g, '');
    const fileDir = path.dirname(file);
    const expand = (value: string) => value
        .replace(/\$\(MSBuildThisFileDirectory\)/gi, fileDir + path.sep)
        .replace(/\$\(MSBuildProjectDirectory\)/gi, projectDir);

    for (const group of xml.matchAll(/<ItemGroup\b[^>]*>([\s\S]*?)<\/ItemGroup\s*>/gi)) {
        for (const item of group[1].matchAll(/<([\w.]+)\b([^>]*?)\bInclude\s*=\s*"([^"]*)"/g)) {
            const itemType = item[1];
            if (NOT_FILES.has(itemType)) {
                continue;
            }
            for (const include of item[3].split(';').map(part => expand(part.trim())).filter(Boolean)) {
                // A property or item the project file alone cannot say
                if (/[$@%]\(/.test(include)) {
                    continue;
                }
                for (const fullPath of await resolveInclude(include, fileDir)) {
                    entries.push({ fullPath, virtualPath: fullPath, itemType, linked: false });
                }
            }
        }
    }

    if (depth > 0) {
        return;
    }
    // A shared project's files are in its .projitems
    for (const imported of xml.matchAll(/<Import\b[^>]*\bProject\s*=\s*"([^"]*\.projitems)"/gi)) {
        const target = expand(imported[1]);
        if (!/[$@%]\(/.test(target)) {
            await readItems(path.resolve(fileDir, target.replace(/[\\/]/g, path.sep)), projectDir, entries, depth + 1);
        }
    }
}

/** The files an `Include` names: one path, or the files a wildcard matches (build output and npm's packages left out) */
async function resolveInclude(include: string, baseDir: string): Promise<string[]> {
    const pattern = path.resolve(baseDir, include.replace(/[\\/]/g, path.sep));
    if (!/[*?]/.test(pattern)) {
        return [pattern];
    }
    const segments = pattern.split(path.sep);
    const firstWild = segments.findIndex(segment => /[*?]/.test(segment));
    const root = segments.slice(0, firstWild).join(path.sep) || path.sep;
    const files: string[] = [];
    const walk = async (dir: string): Promise<void> => {
        const children = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [] as fs.Dirent[]);
        for (const child of children) {
            if (files.length >= MAX_WILDCARD_FILES) {
                return;
            }
            const full = path.join(dir, child.name);
            if (child.isDirectory()) {
                if (!HARD_SKIP_DIRECTORIES.includes(child.name)) {
                    await walk(full);
                }
            } else if (minimatch(full.split(path.sep).join('/'), pattern.split(path.sep).join('/'), { dot: true, nocase: process.platform !== 'linux' })) {
                files.push(full);
            }
        }
    };
    await walk(root);
    return files;
}
