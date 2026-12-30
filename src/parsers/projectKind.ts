/** The project file without its XML comments: a commented-out element must not count (their #35) */
const withoutComments = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, '');

const BLAZOR_WEBASSEMBLY_SDK = /^Microsoft\.NET\.Sdk\.BlazorWebAssembly(\/|$)/i;

/** The WebAssembly client of a Blazor Web App: its assets are served by the server project, it does not start by itself */
const isHostedClient = (projectXml: string) => /<StaticWebAssetProjectMode>\s*Default\s*<\/StaticWebAssetProjectMode>/i.test(projectXml);

/** SDKs whose projects build an executable without setting `OutputType` */
const EXECUTABLE_SDKS = /^(Microsoft\.NET\.Sdk\.(Web|Worker|BlazorWebAssembly)|Aspire\.AppHost\.Sdk)(\/|$)/i;

/** The SDKs of a project file, from `<Project Sdk="...">` and `<Sdk Name="..." />` (either quote) */
export function projectSdks(projectXml: string): string[] {
    return [
        ...[...projectXml.matchAll(/<Project\b[^>]*\bSdk\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)].flatMap(m => (m[1] ?? m[2]).split(';')),
        ...[...projectXml.matchAll(/<Sdk\b[^>]*\bName\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)].map(m => m[1] ?? m[2]),
    ].map(sdk => sdk.trim());
}

/** Whether a project file uses the web SDK (ASP.NET Core) */
export function isWebProject(projectXml: string): boolean {
    return projectSdks(withoutComments(projectXml)).some(sdk => /^Microsoft\.NET\.Sdk\.Web(\/|$)/i.test(sdk));
}

/**
 * Whether the project runs Blazor WebAssembly code in the browser, which the C# extension's `blazorwasm` debug type debugs:
 * `standalone` (the Blazor WebAssembly SDK, served by its development server through `dotnet run`), `hosted` (a web project
 * serving a WebAssembly client: the server of a Blazor Web App with WebAssembly or Auto interactivity, or of an ASP.NET Core
 * hosted app; it references Microsoft.AspNetCore.Components.WebAssembly.Server), `client` (the WebAssembly project such a server
 * serves: the Blazor WebAssembly SDK with `StaticWebAssetProjectMode` Default, as `dotnet new blazor` writes it), undefined for anything else
 */
export function blazorWebAssemblyKind(xml: string): 'standalone' | 'hosted' | 'client' | undefined {
    const projectXml = withoutComments(xml);
    const sdks = projectSdks(projectXml);
    if (sdks.some(sdk => BLAZOR_WEBASSEMBLY_SDK.test(sdk))) {
        return isHostedClient(projectXml) ? 'client' : isExecutableProject(projectXml) ? 'standalone' : undefined;
    }
    const servesClient = /<PackageReference\b[^>]*\b(?:Include|Update)\s*=\s*["']Microsoft\.AspNetCore\.Components\.WebAssembly\.Server["']/i.test(projectXml);
    return servesClient && isWebProject(projectXml) && isExecutableProject(projectXml) ? 'hosted' : undefined;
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
    // The Blazor WebAssembly SDK builds an Exe, also for the client of a Blazor Web App, which only its server starts
    if (sdks.some(sdk => BLAZOR_WEBASSEMBLY_SDK.test(sdk)) && isHostedClient(projectXml)) {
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

/** Whether the project (with the props files it imports) references Entity Framework 6 (the `EntityFramework` package): its migrations run with ef6 */
export function usesEntityFramework6(projectText: string): boolean {
    return /<PackageReference\b[^>]*\b(?:Include|Update)\s*=\s*["']EntityFramework["']/i.test(withoutComments(projectText));
}

/** The Entity Framework a restore resolved for a project: the version of `EntityFramework` (EF6) and of `Microsoft.EntityFrameworkCore` */
export interface RestoredEntityFramework {
    readonly ef6?: string;
    readonly core?: string;
}

/**
 * The Entity Framework among the packages a project uses, as its last restore resolved them (`obj/project.assets.json`): the packages
 * it references and those they depend on, in any framework (#206: a data-access project that gets EntityFramework through a company
 * package). EF Core counts by `Microsoft.EntityFrameworkCore` itself, which every provider brings (the abstractions alone do not);
 * packages that only a referenced project brings do not count (its migrations live there). Undefined when the file is not restore output.
 */
export function entityFrameworkInAssets(assetsJson: string): RestoredEntityFramework | undefined {
    type Entry = { type?: string; dependencies?: Record<string, unknown> };
    let assets: { targets?: Record<string, Record<string, Entry>>; project?: { frameworks?: Record<string, { dependencies?: Record<string, unknown> }> } };
    try {
        assets = JSON.parse(assetsJson) as typeof assets;
    } catch {
        return undefined;
    }
    if (!assets?.targets || typeof assets.targets !== 'object') {
        return undefined;
    }
    // By lower-case id over every framework's target (runtime graphs like `net10.0/win-x64` left out): its versions and dependencies
    const packages = new Map<string, { versions: Set<string>; dependencies: Set<string> }>();
    for (const [targetKey, target] of Object.entries(assets.targets)) {
        if (targetKey.includes('/')) {
            continue;
        }
        for (const [key, entry] of Object.entries(target ?? {})) {
            const slash = key.lastIndexOf('/');
            if (entry?.type !== 'package' || slash < 0) {
                continue;
            }
            const id = key.slice(0, slash).toLowerCase();
            const known = packages.get(id) ?? { versions: new Set<string>(), dependencies: new Set<string>() };
            known.versions.add(key.slice(slash + 1));
            Object.keys(entry.dependencies ?? {}).forEach(dependency => known.dependencies.add(dependency.toLowerCase()));
            packages.set(id, known);
        }
    }
    const reached = new Set<string>();
    const pending = Object.values(assets.project?.frameworks ?? {}).flatMap(framework => Object.keys(framework?.dependencies ?? {}).map(id => id.toLowerCase()));
    while (pending.length > 0) {
        const id = pending.pop()!;
        if (!reached.has(id) && packages.has(id)) {
            reached.add(id);
            pending.push(...packages.get(id)!.dependencies);
        }
    }
    const versionOf = (id: string) => reached.has(id) ? [...packages.get(id)!.versions][0] : undefined;
    const ef6 = versionOf('entityframework');
    const core = versionOf('microsoft.entityframeworkcore');
    return { ...(ef6 && { ef6 }), ...(core && { core }) };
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

/**
 * Every project file, for the file watchers (a `.projitems` is not one: its shared project is); in any case, as the solution
 * watcher's (#101: Windows file systems ignore case, the glob does not everywhere: App.CSPROJ was never seen)
 */
export const PROJECT_FILE_GLOB = '**/*.*[pP][rR][oO][jJ]';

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

/**
 * Whether `dotnet sln add` can add the project. It evaluates the project with MSBuild: Visual Studio-only types (`.shproj`,
 * `.vcxproj`, `.pyproj`, `.njsproj`, `.wapproj`) make it throw (an import that is "part of a Visual Studio component") and a
 * plain `.proj` it skips with exit code 0 ("unknown project type"); those get their solution entry written by us.
 */
export function dotnetSlnAddHandles(file: string): boolean {
    return /\.(cs|vb|fs|es|sql|dc|wix)proj$/i.test(file);
}

/** The project type GUID Visual Studio writes for a project file, by its extension; any other: the Common Project System's */
const VS_PROJECT_TYPES: Readonly<Record<string, string>> = {
    '.csproj': '{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}',
    '.vbproj': '{F184B08F-C81C-45F6-A57F-5ABD9991F28F}',
    '.fsproj': '{F2A71F9B-5D33-465A-A702-920D77279786}',
    '.shproj': '{D954291E-2A0B-460D-934E-DC6B0785DB48}',
    '.vcxproj': '{8BC9CEB8-8B4A-11D0-8D11-00A0C91BC942}',
    '.esproj': '{54A90642-561A-4BB1-A94E-469ADEE60C69}',
    '.njsproj': '{9092AA53-FB77-4645-B42D-1CCCA6BD08BD}',
    '.pyproj': '{888888A0-9F3D-457C-B088-3A5042F75D52}',
    '.wapproj': '{C7167F0D-BC9F-4E6E-AFE1-012C56B48DB5}',
    '.wixproj': '{930C7802-8A8C-48F9-8165-68863BCCD9DD}',
    '.sqlproj': '{42EA0DBD-9CF1-443E-919E-BE9C484E4577}',
    '.dcproj': '{E53339B2-1760-4266-BCC7-CA923CBCF16C}',
};
const CPS_PROJECT_TYPE = '{13B669BE-BB05-4DDF-9536-439F39A36129}';

/** Extensions a .slnx knows the type of (Microsoft.VisualStudio.SolutionPersistence's built-in table): their `<Project>` needs no `Type` */
const SLNX_BUILT_IN_TYPES = new Set(['.csproj', '.vbproj', '.fsproj', '.shproj', '.vcxproj', '.esproj', '.njsproj', '.wixproj', '.dcproj']);

/** The type GUID of a project file in a .sln (`{...}`, upper case) */
export function slnProjectTypeGuid(file: string): string {
    return VS_PROJECT_TYPES[extensionOf(file)] ?? CPS_PROJECT_TYPE;
}

/** The `Type` of a project file's `<Project>` in a .slnx (lower case, no braces), undefined when the .slnx knows its extension */
export function slnxProjectType(file: string): string | undefined {
    return SLNX_BUILT_IN_TYPES.has(extensionOf(file)) ? undefined : slnProjectTypeGuid(file).replace(/[{}]/g, '').toLowerCase();
}

function extensionOf(file: string): string {
    return (/\.[^./\\]+$/.exec(file)?.[0] ?? '').toLowerCase();
}
