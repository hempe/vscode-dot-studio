import * as fs from 'fs/promises';
import * as path from 'path';
import { parseListSdks } from '../build/sdk/globalJson';
import { parseGlobalConfigRules, type AnalyzerRule } from './editorConfigSettings';

/** Runs dotnet with the arguments in the folder; its output, or undefined when it did not run */
export type RunDotnet = (args: string[], cwd: string) => Promise<string | undefined>;

/**
 * The rules of the .NET SDK's own analyzers (the code-quality rules CAxxxx and the code-style rules IDExxxx) for the Analyzers tab:
 * the SDK the folder builds with (`dotnet --version` there follows global.json) ships them as `analysislevel<category>_<version>_all.globalconfig`
 * files, a `# CA1000: Title` comment above each rule. Visual Studio lists the rules of the analyzers the projects reference; the SDK's are
 * the ones every SDK-style project has.
 */
export async function loadSdkAnalyzerRules(folder: string, run: RunDotnet): Promise<{ rules: AnalyzerRule[]; sdk?: string; fallback?: boolean }> {
    const [version, list] = await Promise.all([run(['--version'], folder), run(['--list-sdks'], folder)]);
    // Newest first; `dotnet --version` fails when global.json pins an SDK that is not installed (and no roll-forward finds one): then the newest
    const sdks = parseListSdks(list ?? '');
    const pinned = sdks.find(candidate => candidate.version === version?.trim());
    const sdk = pinned ?? sdks[0];
    if (!sdk) {
        return { rules: [] };
    }
    const base = path.join(sdk.folder, sdk.version, 'Sdks', 'Microsoft.NET.Sdk');
    const rules: AnalyzerRule[] = [];
    const analyzers = path.join(base, 'analyzers', 'build', 'config');
    const files = await fs.readdir(analyzers).catch(() => [] as string[]);
    const byCategory = new Map<string, { major: number; file: string }>();
    for (const file of files) {
        const match = /^analysislevel([a-z]+)_(\d+)_all\.globalconfig$/i.exec(file);
        if (match) {
            const major = Number(match[2]);
            const known = byCategory.get(match[1]);
            if (!known || major > known.major) {
                byCategory.set(match[1], { major, file });
            }
        }
    }
    for (const [category, { file }] of byCategory) {
        const text = await fs.readFile(path.join(analyzers, file), 'utf8').catch(() => '');
        rules.push(...parseGlobalConfigRules(text, category[0].toUpperCase() + category.slice(1).toLowerCase()));
    }
    const style = await fs.readFile(path.join(base, 'codestyle', 'cs', 'build', 'config', 'analysislevelstyle_all.globalconfig'), 'utf8').catch(() => '');
    rules.push(...parseGlobalConfigRules(style, 'Style'));
    return { rules, sdk: sdk.version, fallback: pinned ? undefined : true };
}
