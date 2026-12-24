import * as fs from 'fs';
import * as path from 'path';
import { ProjectFeatures, TypeChoice } from '../../types/scaffolding';
import { namespaceSegment } from '../templates/itemTemplates';

/**
 * The classes Add New Scaffolded Item offers as model classes and DbContexts, read from the C# files of the project and the projects it
 * references (Visual Studio lists the types of the compilation; without one, the source files are what there is). A text scan: types
 * from packages are not listed, a DbContext deriving from one outside the scanned projects only when its base's name ends in DbContext.
 */

export interface FoundClass {
    readonly fullName: string;
    readonly name: string;
    readonly kind: 'model' | 'dbContext';
    /** The base class's name without namespace and type arguments */
    readonly base?: string;
}

/** Comments and string literals blanked out: what they contain is not code */
const withoutCommentsAndStrings = (source: string) =>
    source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|@"(?:[^"]|"")*"|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)'/g, match => match.replace(/[^\n]/g, ' '));

const NOT_MODELS = new Set(['Migration', 'ModelSnapshot']);

/** The classes and records of a C# file */
export function classesIn(source: string): FoundClass[] {
    const code = withoutCommentsAndStrings(source);
    const namespaces = [...code.matchAll(/\bnamespace\s+([\w.]+)\s*[;{]/g)].map(m => ({ index: m.index!, name: m[1] }));
    const found: FoundClass[] = [];
    const declaration = /\b((?:(?:public|internal|private|protected|sealed|abstract|static|partial|unsafe|file|new)\s+)*)(class|record(?:\s+class)?)\s+([A-Za-z_]\w*)\s*(<[^>]*>)?([^{;]*)/g;
    for (const match of code.matchAll(declaration)) {
        const [, modifiers, , name, typeParameters, rest] = match;
        const namespace = namespaces.filter(ns => ns.index < match.index!).pop()?.name;
        // the primary constructor's parameters, then `: Base(args)` or `: Base<T>`
        const afterParameters = rest.replace(/^\s*\((?:[^()]|\([^()]*\))*\)/, '');
        const base = /^\s*:\s*(?:global::)?([A-Za-z_][\w.]*)/.exec(afterParameters)?.[1].split('.').pop();
        if (/\b(static|abstract)\b/.test(modifiers) || typeParameters || (base && NOT_MODELS.has(base))) {
            continue;
        }
        found.push({
            fullName: namespace ? `${namespace}.${name}` : name,
            name,
            kind: base && /DbContext$/.test(base) ? 'dbContext' : 'model',
            base,
        });
    }
    return found;
}

const SKIPPED_FOLDERS = new Set(['bin', 'obj', 'node_modules', 'wwwroot', '.git', '.vs']);
const isProjectFile = (file: string) => /\.(cs|fs|vb)proj$/i.test(file);

function sourceFiles(dir: string, root: string, files: string[]): void {
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }
    // A folder with its own project file belongs to that project
    if (dir !== root && entries.some(entry => entry.isFile() && isProjectFile(entry.name))) {
        return;
    }
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name.toLowerCase()) && !entry.name.startsWith('.')) {
            sourceFiles(full, root, files);
        } else if (entry.isFile() && entry.name.endsWith('.cs')) {
            files.push(full);
        }
    }
}

/** A ProjectReference (its attributes and child elements) whose assembly is not compiled against: an analyzer or source generator
 * (`OutputItemType="Analyzer"`) or `ReferenceOutputAssembly="false"`, as MSBuild leaves them out of the compile references (#113) */
const notCompiledAgainst = (reference: string) =>
    /\bOutputItemType\s*=\s*"\s*Analyzer\s*"|<OutputItemType>\s*Analyzer\s*<\/OutputItemType>/i.test(reference)
    || /\bReferenceOutputAssembly\s*=\s*"\s*false\s*"|<ReferenceOutputAssembly>\s*false\s*<\/ReferenceOutputAssembly>/i.test(reference);

function referencedProjects(projectPath: string): string[] {
    try {
        const content = fs.readFileSync(projectPath, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
        return [...content.matchAll(/<ProjectReference\b[^>]*?\bInclude\s*=\s*"([^"]+)"[^>]*?(?:\/>|>[\s\S]*?<\/ProjectReference\s*>)/g)]
            .filter(match => !notCompiledAgainst(match[0]))
            .map(match => path.resolve(path.dirname(projectPath), match[1].replace(/[\\/]/g, path.sep)));
    } catch {
        return [];
    }
}

/** Model classes and DbContexts of the project and the projects it references (directly or through others), sorted by name */
export function scanProjectTypes(projectPath: string): { models: TypeChoice[]; dbContexts: TypeChoice[] } {
    const seen = new Set<string>();
    const queue = [path.resolve(projectPath)];
    const classes: FoundClass[] = [];
    while (queue.length > 0) {
        const project = queue.shift()!;
        if (seen.has(project)) {
            continue;
        }
        seen.add(project);
        const files: string[] = [];
        sourceFiles(path.dirname(project), path.dirname(project), files);
        for (const file of files) {
            try {
                classes.push(...classesIn(fs.readFileSync(file, 'utf8')));
            } catch {
                // unreadable: left out
            }
        }
        queue.push(...referencedProjects(project));
    }
    // A class deriving from a DbContext found here is one too (also through several levels)
    const contexts = new Set(classes.filter(c => c.kind === 'dbContext').map(c => c.name));
    for (let changed = true; changed;) {
        changed = false;
        for (const c of classes) {
            if (c.base && contexts.has(c.base) && !contexts.has(c.name)) {
                contexts.add(c.name);
                changed = true;
            }
        }
    }
    const unique = (list: FoundClass[]) => [...new Map(list.map(c => [c.fullName, { fullName: c.fullName, name: c.name }])).values()]
        .sort((a, b) => a.name.localeCompare(b.name) || a.fullName.localeCompare(b.fullName));
    return {
        models: unique(classes.filter(c => !contexts.has(c.name))),
        dbContexts: unique(classes.filter(c => contexts.has(c.name))),
    };
}

/** The C# files of the project and the projects it references (directly or through others), with their paths relative to the project's folder */
export function projectSources(projectPath: string): { file: string; text: string }[] {
    const root = path.dirname(path.resolve(projectPath));
    const seen = new Set<string>();
    const queue = [path.resolve(projectPath)];
    const sources: { file: string; text: string }[] = [];
    while (queue.length > 0) {
        const project = queue.shift()!;
        if (seen.has(project)) {
            continue;
        }
        seen.add(project);
        const files: string[] = [];
        sourceFiles(path.dirname(project), path.dirname(project), files);
        for (const file of files) {
            try {
                sources.push({ file: path.relative(root, file).split(path.sep).join('/'), text: fs.readFileSync(file, 'utf8') });
            } catch {
                // unreadable: left out
            }
        }
        queue.push(...referencedProjects(project));
    }
    return sources;
}

/** The project's RootNamespace (default: the project name, invalid characters as `_`) */
export function rootNamespace(projectPath: string, projectContent: string): string {
    const name = path.basename(projectPath, path.extname(projectPath));
    return /<RootNamespace>\s*([^<]+?)\s*<\/RootNamespace>/.exec(projectContent)?.[1] ?? name.replace(/[^\w.]/g, '_');
}

/** A folder's namespace without MSBuild: RootNamespace + the folders (each as a namespace segment), as Add New Item names it */
export function folderNamespace(projectPath: string, projectContent: string, folder: string): string {
    const relative = path.relative(path.dirname(projectPath), folder);
    const segments = relative && relative !== '.' ? relative.split(/[\\/]/).filter(Boolean).map(namespaceSegment) : [];
    return [rootNamespace(projectPath, projectContent), ...segments].join('.');
}

/** Visual Studio's name for a new DbContext: `<RootNamespace>.Data.<project name without dots and dashes>Context` */
export function newDbContextName(projectPath: string, projectContent: string): string {
    const name = path.basename(projectPath, path.extname(projectPath));
    return `${rootNamespace(projectPath, projectContent)}.Data.${name.replace(/[^A-Za-z0-9_]/g, '')}Context`;
}

/** The code of the C# files of the project's folder (`Program.cs`, `Startup.cs`), comments and strings blanked out */
function startupCode(projectDir: string): string {
    try {
        return fs.readdirSync(projectDir).filter(file => file.endsWith('.cs'))
            .map(file => withoutCommentsAndStrings(fs.readFileSync(path.join(projectDir, file), 'utf8'))).join('\n');
    } catch {
        return '';
    }
}

/** Whether the project registers Razor Pages (`AddRazorPages()` / `MapRazorPages()` in a C# file of its folder, `Program.cs` or `Startup.cs`) */
export function usesRazorPages(projectDir: string): boolean {
    return /\b(AddRazorPages|MapRazorPages)\s*\(/.test(startupCode(projectDir));
}

/**
 * Whether the project has MVC (controllers with views registered in `Program.cs` or `Startup.cs`, or a `Views` folder) and Blazor
 * (Razor components or Blazor Server registered): Visual Studio offers its Razor View scaffolders with MVC, its Razor Component ones with Blazor
 */
export function projectFeatures(projectDir: string): ProjectFeatures {
    const code = startupCode(projectDir);
    let views = false;
    try {
        views = fs.statSync(path.join(projectDir, 'Views')).isDirectory();
    } catch {
        // no Views folder
    }
    return {
        mvc: views || /\b(AddControllersWithViews|AddMvc|MapControllerRoute|MapDefaultControllerRoute|MapAreaControllerRoute)\s*[(<]/.test(code),
        blazor: /\b(AddRazorComponents|AddServerSideBlazor|MapRazorComponents|MapBlazorHub)\s*[(<]/.test(code),
    };
}
