/** The project file without its XML comments: a commented-out element must not count (their #35) */
const withoutComments = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, '');

/** SDKs whose projects build an executable without setting `OutputType` */
const EXECUTABLE_SDKS = /^(Microsoft\.NET\.Sdk\.(Web|Worker)|Aspire\.AppHost\.Sdk)(\/|$)/i;

/** The SDKs of a project file, from `<Project Sdk="...">` and `<Sdk Name="..." />` */
function projectSdks(projectXml: string): string[] {
    return [
        ...[...projectXml.matchAll(/<Project\b[^>]*\bSdk\s*=\s*"([^"]+)"/gi)].flatMap(m => m[1].split(';')),
        ...[...projectXml.matchAll(/<Sdk\b[^>]*\bName\s*=\s*"([^"]+)"/gi)].map(m => m[1]),
    ].map(sdk => sdk.trim());
}

/** Whether a project file uses the web SDK (ASP.NET Core) */
export function isWebProject(projectXml: string): boolean {
    return projectSdks(withoutComments(projectXml)).some(sdk => /^Microsoft\.NET\.Sdk\.Web(\/|$)/i.test(sdk));
}

/**
 * Whether a project file builds something you can start, i.e. it can be the startup project.
 * Reads the project file only; an `OutputType` set in Directory.Build.props is not seen.
 * Test projects don't count: they build an Exe for the test runner, but are run through tests.
 */
export function isExecutableProject(xml: string): boolean {
    const projectXml = withoutComments(xml);
    const sdks = projectSdks(projectXml);

    const isTestProject = /<IsTestProject>\s*true\s*<\/IsTestProject>/i.test(projectXml)
        || /<PackageReference\b[^>]*\bInclude\s*=\s*"Microsoft\.NET\.Test\.Sdk"/i.test(projectXml)
        || sdks.some(sdk => /^MSTest\.Sdk(\/|$)/i.test(sdk));
    if (isTestProject) {
        return false;
    }

    const outputType = /<OutputType>\s*([^<\s]+)\s*<\/OutputType>/i.exec(projectXml)?.[1];
    if (outputType) {
        return /^(Exe|WinExe)$/i.test(outputType);
    }
    return sdks.some(sdk => EXECUTABLE_SDKS.test(sdk));
}

/** Whether the project (with the props files it imports) references Entity Framework Core: it gets the Entity Framework menu */
export function usesEntityFramework(projectText: string): boolean {
    return /<PackageReference\b[^>]*\b(?:Include|Update)\s*=\s*["']Microsoft\.EntityFrameworkCore(?:\.[\w.]+)?["']/i.test(withoutComments(projectText));
}

/**
 * What a project file is: a .NET project (C#, Visual Basic, F#: the full project menu), a JavaScript project (Visual Studio's
 * JavaScript Project System, `.esproj`), a SQL database project (`.sqlproj`), or any other MSBuild project (`.shproj`, `.dcproj`,
 * `.vcxproj`, `.wixproj`, `.proj`...: its files and Build, nothing per type; vscode-solution-explorer's #327)
 */
export type ProjectFileKind = 'dotnet' | 'javascript' | 'sql' | 'msbuild';

/** MSBuild project files end in `proj` (`.csproj`, `.sqlproj`, `.proj`...); `.vdproj` (setup) and `.vcproj` (C++ before 2010) are not MSBuild */
const MSBUILD_PROJECT_FILE = /\.\w*proj$/i;
const NOT_MSBUILD = /\.(vdproj|vcproj)$/i;

/** Every project file, for the file watchers (a `.projitems` is not one: its shared project is) */
export const PROJECT_FILE_GLOB = '**/*.*proj';

/** What Add Existing Project offers (a file dialog filters by extension, not by pattern) */
export const PROJECT_FILE_EXTENSIONS: readonly string[] = [
    'csproj', 'vbproj', 'fsproj', 'esproj', 'sqlproj', 'shproj', 'dcproj', 'vcxproj', 'wixproj', 'wapproj', 'pyproj', 'njsproj', 'proj',
];

export function projectFileKind(file: string): ProjectFileKind | undefined {
    if (!MSBUILD_PROJECT_FILE.test(file) || NOT_MSBUILD.test(file)) {
        return undefined;
    }
    return /\.(cs|vb|fs)proj$/i.test(file) ? 'dotnet'
        : /\.esproj$/i.test(file) ? 'javascript'
            : /\.sqlproj$/i.test(file) ? 'sql'
                : 'msbuild';
}

/** Whether the file is an MSBuild project file the solution can hold as a project */
export function isMsbuildProjectFile(file: string): boolean {
    return projectFileKind(file) !== undefined;
}
