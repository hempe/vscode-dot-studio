import { parseSdkList, parseSdkProbe, sdkDownloadUrl } from '../../../../services/shared/dotnetSdkStatus';

// What dotnet 11 prints for `dotnet --version` under a global.json whose SDK is not installed (exit code 155)
const GLOBAL_JSON_OUTPUT = `The command could not be loaded, possibly because:
  * You intended to execute a .NET application:
      The application '--version' does not exist or is not a managed .dll or .exe.
  * You intended to execute a .NET SDK command:
      A compatible .NET SDK was not found.

Requested SDK version: 9.0.999
global.json file: /work/Contoso/global.json

Installed SDKs:
8.0.134 [/usr/share/dotnet/sdk]

Install the [9.0.999] .NET SDK or update [/work/Contoso/global.json] to match an installed SDK.

Learn about SDK resolution:
https://aka.ms/dotnet/sdk-not-found
`;

describe('parseSdkProbe', () => {
    it('reads no dotnet in PATH as a missing SDK', () => {
        expect(parseSdkProbe({ code: 'ENOENT', stdout: '', stderr: '' })).toEqual({ kind: 'missing' });
    });

    it('reads a dotnet with runtimes only as a missing SDK', () => {
        const stderr = 'The command could not be loaded, possibly because:\n  * You intended to execute a .NET SDK command:\n      No .NET SDKs were found.\n\nDownload a .NET SDK:\nhttps://aka.ms/dotnet/download\n';
        expect(parseSdkProbe({ code: 145, stdout: '', stderr })).toEqual({ kind: 'missing' });
    });

    it('reads the version and the file of a global.json whose SDK is not installed', () => {
        expect(parseSdkProbe({ code: 155, stdout: '', stderr: GLOBAL_JSON_OUTPUT }))
            .toEqual({ kind: 'globalJson', requested: '9.0.999', globalJson: '/work/Contoso/global.json' });
    });

    it('reads a Windows path of the global.json (in stdout, CRLF)', () => {
        const text = GLOBAL_JSON_OUTPUT.replace('/work/Contoso/global.json', 'C:\\work\\Contoso\\global.json').replace(/\n/g, '\r\n');
        expect(parseSdkProbe({ code: 155, stdout: text, stderr: '' }))
            .toEqual({ kind: 'globalJson', requested: '9.0.999', globalJson: 'C:\\work\\Contoso\\global.json' });
    });

    it('is nothing when an SDK answers, or the command failed for another reason', () => {
        expect(parseSdkProbe({ stdout: '10.0.116\n', stderr: '' })).toBeUndefined();
        expect(parseSdkProbe({ code: 'ETIMEDOUT', stdout: '', stderr: '' })).toBeUndefined();
        expect(parseSdkProbe({ code: 1, stdout: '', stderr: 'Something else went wrong' })).toBeUndefined();
    });
});

describe('parseSdkList', () => {
    it('reads the versions of dotnet --list-sdks', () => {
        expect(parseSdkList('8.0.134 [/usr/share/dotnet/sdk]\r\n10.0.116 [C:\\Program Files\\dotnet\\sdk]\n11.0.100-preview.1.25 [/x]\n'))
            .toEqual(['8.0.134', '10.0.116', '11.0.100-preview.1.25']);
        expect(parseSdkList('')).toEqual([]);
    });
});

describe('sdkDownloadUrl', () => {
    it('is the page of the release the version belongs to', () => {
        expect(sdkDownloadUrl('9.0.999')).toBe('https://dotnet.microsoft.com/download/dotnet/9.0');
        expect(sdkDownloadUrl('10.0.100-rc.2.25502.107')).toBe('https://dotnet.microsoft.com/download/dotnet/10.0');
    });

    it('is the general download page without a version', () => {
        expect(sdkDownloadUrl()).toBe('https://dotnet.microsoft.com/download');
        expect(sdkDownloadUrl('latest')).toBe('https://dotnet.microsoft.com/download');
    });
});
