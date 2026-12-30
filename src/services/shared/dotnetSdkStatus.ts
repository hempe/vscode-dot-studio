/**
 * What `dotnet --version` in a solution's folder says about the .NET SDK: nothing wrong, no `dotnet` at all, a `dotnet` without an
 * SDK (a runtime only), or a `global.json` that asks for an SDK that is not installed. Free of vscode: the check (dotnetSdkCheck.ts)
 * runs the command and shows the message.
 */
export type SdkProblem =
    /** No `dotnet` in PATH (`spawn dotnet ENOENT`), or a `dotnet` with runtimes only ("No .NET SDKs were found") */
    | { kind: 'missing' }
    /** The SDK a `global.json` asks for is not installed (and its roll-forward finds none) */
    | { kind: 'globalJson'; requested: string; globalJson: string | undefined };

/** The outcome of running `dotnet --version`: the error's code (`ENOENT`, an exit code), and what it printed */
export interface SdkProbe {
    code?: string | number;
    stdout: string;
    stderr: string;
}

/** The problem `dotnet --version` reports, or undefined when an SDK answered (or it failed for another reason: not ours to explain) */
export function parseSdkProbe(probe: SdkProbe): SdkProblem | undefined {
    if (probe.code === 'ENOENT') {
        return { kind: 'missing' };
    }
    const text = `${probe.stdout}\n${probe.stderr}`;
    const requested = /Requested SDK version:\s*(\S+)/.exec(text)?.[1];
    if (requested && /compatible .NET SDK was not found/i.test(text)) {
        const globalJson = /global\.json file:\s*(.+?)\s*$/m.exec(text)?.[1];
        return { kind: 'globalJson', requested, globalJson };
    }
    if (/No \.NET SDKs were found/i.test(text)) {
        return { kind: 'missing' };
    }
    return undefined;
}

/** The versions of `dotnet --list-sdks` ("10.0.116 [/usr/share/dotnet/sdk]" per line) */
export function parseSdkList(output: string): string[] {
    return output.split(/\r?\n/).map(line => /^\s*(\d+\.\d+\.\S+)\s+\[/.exec(line)?.[1]).filter((version): version is string => !!version);
}

export const DOTNET_DOWNLOAD_URL = 'https://dotnet.microsoft.com/download';

/** The download page of an SDK version's .NET release (9.0.100 -> .../download/dotnet/9.0); the general page for a version it can't read */
export function sdkDownloadUrl(version?: string): string {
    const match = version ? /^(\d+)\.(\d+)/.exec(version) : null;
    return match ? `${DOTNET_DOWNLOAD_URL}/dotnet/${match[1]}.${match[2]}` : DOTNET_DOWNLOAD_URL;
}
