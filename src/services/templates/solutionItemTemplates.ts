import { TemplateInfo } from '../../types/templateWizard';

/**
 * The `dotnet new` item templates that belong next to a solution (Add New Item on the solution or a solution folder),
 * with the file each writes: the wizard asks before one replaces a file that is there
 */
const SOLUTION_ITEM_FILES: Readonly<Record<string, string>> = {
    editorconfig: '.editorconfig',
    gitignore: '.gitignore',
    gitattributes: '.gitattributes',
    globaljson: 'global.json',
    nugetconfig: 'nuget.config',
    'tool-manifest': '.config/dotnet-tools.json',
    buildprops: 'Directory.Build.props',
    buildtargets: 'Directory.Build.targets',
    packagesprops: 'Directory.Packages.props',
};

/** Files written directly, without a template: Visual Studio's Text File and JSON File */
export interface PlainFile {
    readonly kind: 'text' | 'json';
    readonly label: string;
    readonly defaultName: string;
    readonly extension: string;
    readonly content: string;
}

export const PLAIN_FILES: readonly PlainFile[] = [
    { kind: 'text', label: 'Text File', defaultName: 'TextFile1.txt', extension: '.txt', content: '' },
    { kind: 'json', label: 'JSON File', defaultName: 'JsonFile1.json', extension: '.json', content: '{\n}\n' },
];

/** The installed item templates that make sense outside a project, in the order above (not language-specific) */
export function solutionItemTemplates(templates: TemplateInfo[]): TemplateInfo[] {
    const order = Object.keys(SOLUTION_ITEM_FILES);
    return templates
        .filter(template => template.type === 'item' && !template.language && template.shortName in SOLUTION_ITEM_FILES)
        .sort((a, b) => order.indexOf(a.shortName) - order.indexOf(b.shortName));
}

/** The file a solution item template writes, relative to the folder it runs in (`/`-separated) */
export function solutionItemFileName(shortName: string): string | undefined {
    return Object.prototype.hasOwnProperty.call(SOLUTION_ITEM_FILES, shortName) ? SOLUTION_ITEM_FILES[shortName] : undefined;
}

/** The typed name, with the file's extension when it has none */
export function plainFileName(file: PlainFile, name: string): string {
    return /\.[^./\\]+$/.test(name) ? name : `${name}${file.extension}`;
}
