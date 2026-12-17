import { t } from '../../core/i18n';

/** The shared frameworks a test app or test host can need, by the names users know them by */
const RUNTIME_NAMES: Readonly<Record<string, string>> = {
    'Microsoft.NETCore.App': '.NET',
    'Microsoft.AspNetCore.App': 'ASP.NET Core',
    'Microsoft.WindowsDesktop.App': '.NET Desktop',
};

/** A runtime the .NET host did not find: which one (".NET 9.0"), the target framework it belongs to (net9.0), and the app that needed it */
export interface MissingRuntime {
    readonly runtime: string;
    readonly targetFramework: string;
    /** The app the host started (the test app, or VSTest's testhost.dll in the project's output folder); not in older hosts' output */
    readonly app?: string;
}

/**
 * The runtime the .NET host could not find, from its output: "You must install or update .NET to run this application." with a
 * `Framework: 'Microsoft.NETCore.App', version '9.0.0'` line (.NET 7 and later hosts), or "The framework '...', version '6.0.0' was
 * not found." (older hosts). Undefined for any other output.
 */
export function findMissingRuntime(output: string): MissingRuntime | undefined {
    const framework = /You must install or update \.NET to run this application[\s\S]*?^\s*Framework: '([^']+)', version '(\d+)\.(\d+)/m.exec(output)
        ?? /The framework '([^']+)', version '(\d+)\.(\d+)[^']*'(?: \([^)]*\))? was not found/.exec(output);
    if (!framework) {
        return undefined;
    }
    const [, name, major, minor] = framework;
    const app = /^\s*App: (.+?)\s*$/m.exec(output)?.[1];
    return {
        runtime: `${RUNTIME_NAMES[name] ?? name} ${major}.${minor}`,
        targetFramework: `${Number(major) >= 5 ? 'net' : 'netcoreapp'}${major}.${minor}`,
        ...(app ? { app } : {}),
    };
}

/** "net9.0: the .NET 9.0 runtime is not installed" for output in which the host did not find a runtime; undefined for other output */
export function missingRuntimeMessage(output: string): string | undefined {
    const missing = findMissingRuntime(output);
    return missing && t('{0}: the {1} runtime is not installed', missing.targetFramework, missing.runtime);
}
