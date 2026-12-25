import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadSdkAnalyzerRules } from '../../../../services/editorconfig/sdkAnalyzerRules';

describe('loadSdkAnalyzerRules', () => {
    let root: string;
    const write = (file: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), text);
    };
    const rule = (id: string, title: string) => `# ${id}: ${title}\ndotnet_diagnostic.${id}.severity = warning\n\n`;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-rules-'));
        const config = 'sdk/10.0.100/Sdks/Microsoft.NET.Sdk/analyzers/build/config';
        write(`${config}/analysisleveldesign_9_all.globalconfig`, rule('CA1000', 'Old title'));
        write(`${config}/analysisleveldesign_10_all.globalconfig`, rule('CA1000', 'Do not declare static members on generic types') + rule('CA1001', 'Types that own disposable fields should be disposable'));
        write(`${config}/analysislevelreliability_10_all.globalconfig`, rule('CA2000', 'Dispose objects before losing scope'));
        write(`${config}/analysislevel_10_all.globalconfig`, rule('CA1000', 'Do not declare static members on generic types'));
        write(`${config}/analysisleveldesign_10_none.globalconfig`, rule('CA1001', 'not this file'));
        write('sdk/10.0.100/Sdks/Microsoft.NET.Sdk/codestyle/cs/build/config/analysislevelstyle_all.globalconfig', rule('IDE0007', 'Use implicit type'));
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    test('the rules of the SDK dotnet uses in the folder, per category from the newest version\'s files, the code-style rules as Style', async () => {
        const run = async (args: string[]) => args[0] === '--version' ? '10.0.100\n' : `8.0.100 [${path.join(root, 'other')}]\n10.0.100 [${path.join(root, 'sdk')}]\n`;
        const { rules, sdk } = await loadSdkAnalyzerRules('/work', run);
        expect(sdk).toBe('10.0.100');
        expect(rules).toEqual(expect.arrayContaining([
            { id: 'CA1000', title: 'Do not declare static members on generic types', category: 'Design' },
            { id: 'CA1001', title: 'Types that own disposable fields should be disposable', category: 'Design' },
            { id: 'CA2000', title: 'Dispose objects before losing scope', category: 'Reliability' },
            { id: 'IDE0007', title: 'Use implicit type', category: 'Style' },
        ]));
        expect(rules.filter(found => found.id === 'CA1000')).toHaveLength(1);
        expect(rules.some(found => found.title === 'Old title' || found.title === 'not this file')).toBe(false);
    });

    test('dotnet --version fails (global.json pins an SDK that is not installed): the newest SDK, and it says so', async () => {
        write('sdk/9.0.100/Sdks/Microsoft.NET.Sdk/codestyle/cs/build/config/analysislevelstyle_all.globalconfig', rule('IDE0001', 'Old'));
        const run = async (args: string[]) => args[0] === '--version' ? undefined : `9.0.100 [${path.join(root, 'sdk')}]\n10.0.100 [${path.join(root, 'sdk')}]\n`;
        const result = await loadSdkAnalyzerRules('/work', run);
        expect(result.sdk).toBe('10.0.100');
        expect(result.fallback).toBe(true);
        expect(result.rules.some(found => found.id === 'IDE0007')).toBe(true);
    });

    test('no SDK: no rules', async () => {
        expect(await loadSdkAnalyzerRules('/work', async () => undefined)).toEqual({ rules: [] });
    });
});
