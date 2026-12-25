import * as path from 'path';
import { clearSdkPin, compareSdkVersions, findGlobalJson, parseListSdks, pinSdk, readSdkPin } from '../../../../../services/build/sdk/globalJson';

describe('the SDK of a solution (#176)', () => {
    it('reads dotnet --list-sdks, newest first', () => {
        const output = '8.0.416 [/usr/share/dotnet/sdk]\n10.0.114 [/usr/share/dotnet/sdk]\r\n11.0.100-preview.7.25380.108 [C:\\Program Files\\dotnet\\sdk]\n10.0.200 [/usr/share/dotnet/sdk]\n\n';
        expect(parseListSdks(output)).toEqual([
            { version: '11.0.100-preview.7.25380.108', folder: 'C:\\Program Files\\dotnet\\sdk' },
            { version: '10.0.200', folder: '/usr/share/dotnet/sdk' },
            { version: '10.0.114', folder: '/usr/share/dotnet/sdk' },
            { version: '8.0.416', folder: '/usr/share/dotnet/sdk' },
        ]);
        expect(parseListSdks('')).toEqual([]);
    });

    it('orders versions by their numbers, a preview before its release', () => {
        expect(compareSdkVersions('10.0.114', '9.0.300')).toBeGreaterThan(0);
        expect(compareSdkVersions('10.0.100-rc.1', '10.0.100')).toBeLessThan(0);
        expect(compareSdkVersions('10.0.100-preview.10', '10.0.100-preview.9')).toBeGreaterThan(0);
        expect(compareSdkVersions('10.0.114', '10.0.114')).toBe(0);
    });

    it('finds the global.json dotnet uses: in the folder or the nearest one above it', () => {
        const root = path.resolve('/repo');
        const files = new Set([path.join(root, 'global.json')]);
        expect(findGlobalJson(path.join(root, 'src', 'App'), file => files.has(file))).toBe(path.join(root, 'global.json'));
        files.add(path.join(root, 'src', 'global.json'));
        expect(findGlobalJson(path.join(root, 'src'), file => files.has(file))).toBe(path.join(root, 'src', 'global.json'));
        expect(findGlobalJson(path.resolve('/other'), file => files.has(file))).toBeUndefined();
    });

    it('reads the pin of a global.json (with comments), an empty one when it has no sdk section', () => {
        expect(readSdkPin('{\n  // pinned for the build agents\n  "sdk": { "version": "10.0.114", "rollForward": "latestFeature" }\n}')).toEqual({ version: '10.0.114', rollForward: 'latestFeature' });
        expect(readSdkPin('{ "msbuild-sdks": { "Microsoft.Build.Traversal": "4.1.0" } }')).toEqual({});
        expect(readSdkPin('not json')).toBeUndefined();
    });

    it('a new global.json has the version and the roll-forward policy', () => {
        expect(pinSdk(undefined, '10.0.114', 'latestFeature')).toBe('{\n  "sdk": {\n    "version": "10.0.114",\n    "rollForward": "latestFeature"\n  }\n}\n');
    });

    it('an existing one keeps its other settings, comments and indentation', () => {
        const text = '{\n    // the build agents have 10.0.1xx\n    "sdk": {\n        "version": "10.0.100",\n        "allowPrerelease": false\n    },\n    "msbuild-sdks": { "Microsoft.Build.Traversal": "4.1.0" }\n}\n';
        const pinned = pinSdk(text, '11.0.101', 'latestMinor');
        expect(pinned).toContain('// the build agents have 10.0.1xx');
        expect(pinned).toContain('"allowPrerelease": false');
        expect(pinned).toContain('"msbuild-sdks": { "Microsoft.Build.Traversal": "4.1.0" }');
        expect(pinned).toContain('        "version": "11.0.101"');
        expect(readSdkPin(pinned)).toEqual({ version: '11.0.101', rollForward: 'latestMinor' });
        // one without an sdk section gets one
        expect(readSdkPin(pinSdk('{ "test": { "runner": "Microsoft.Testing.Platform" } }', '10.0.114', 'disable'))).toEqual({ version: '10.0.114', rollForward: 'disable' });
    });

    it('clearing the pin removes version and rollForward; a file with nothing else left can go', () => {
        expect(clearSdkPin('{\n  "sdk": { "version": "10.0.114", "rollForward": "latestFeature" }\n}\n')).toBeUndefined();
        const kept = clearSdkPin('{\n  "sdk": { "version": "10.0.114", "allowPrerelease": true },\n  "test": { "runner": "Microsoft.Testing.Platform" }\n}\n');
        expect(readSdkPin(kept!)).toEqual({});
        expect(kept).toContain('"allowPrerelease": true');
        expect(kept).toContain('"runner": "Microsoft.Testing.Platform"');
        const onlyOther = clearSdkPin('{\n  "sdk": { "version": "10.0.114" },\n  "test": { "runner": "Microsoft.Testing.Platform" }\n}\n');
        expect(onlyOther).not.toContain('"sdk"');
    });
});
