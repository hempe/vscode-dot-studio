import * as path from 'path';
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
    // the .NET 10 SDK writes it at the root, older ones into .config (dotnet tool finds both)
    'tool-manifest': 'dotnet-tools.json',
    buildprops: 'Directory.Build.props',
    buildtargets: 'Directory.Build.targets',
    packagesprops: 'Directory.Packages.props',
};

/** Where else a template's file may be: older SDKs */
const OLDER_PLACES: Readonly<Record<string, string>> = {
    'tool-manifest': '.config/dotnet-tools.json',
};

/** The file a solution item template writes in `folder`: the one there already (where this SDK or an older one put it), otherwise where it goes */
export function solutionItemFile(shortName: string, folder: string, exists: (file: string) => boolean): string | undefined {
    const name = solutionItemFileName(shortName);
    if (!name) {
        return undefined;
    }
    const places = [name, ...(Object.prototype.hasOwnProperty.call(OLDER_PLACES, shortName) ? [OLDER_PLACES[shortName]] : [])]
        .map(place => path.join(folder, ...place.split('/')));
    return places.find(exists) ?? places[0];
}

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
