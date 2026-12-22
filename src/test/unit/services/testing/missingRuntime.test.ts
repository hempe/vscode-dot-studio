import { findMissingRuntime, missingRuntimeMessage } from '../../../../services/testing/missingRuntime';

/** What the .NET host printed for a net9.0 test app without the 9.0 runtime (Linux, .NET 10 host, 2026-12-17) */
const HOST_OUTPUT = `You must install or update .NET to run this application.

App: /tmp/te-rt/test-frameworks/MSTestMtp/bin/Debug/net9.0/MSTestMtp.dll
Architecture: x64
Framework: 'Microsoft.NETCore.App', version '9.0.0' (x64)
.NET location: /usr/share/dotnet/

The following frameworks were found:
  8.0.33 at [/usr/share/dotnet/shared/Microsoft.NETCore.App]
  10.0.14 at [/usr/share/dotnet/shared/Microsoft.NETCore.App]

Learn more:
https://aka.ms/dotnet/app-launch-failed

To install missing framework, download:
https://aka.ms/dotnet-core-applaunch?framework=Microsoft.NETCore.App&framework_version=9.0.0&arch=x64&rid=arch-x64&os=manjaro`;

/** The same for a VSTest project: vstest.console's log message about the test host (one line per host line, no blank lines) */
const VSTEST_LOG = `Microsoft.VisualStudio.TestPlatform.ObjectModel.TestPlatformException: Testhost process for source(s) '/tmp/te-rt/test-frameworks/MSTestVsTest/bin/Debug/net9.0/MSTestVsTest.dll' exited with error: You must install or update .NET to run this application.
App: /tmp/te-rt/test-frameworks/MSTestVsTest/bin/Debug/net9.0/testhost.dll
Architecture: x64
Framework: 'Microsoft.NETCore.App', version '9.0.0' (x64)
.NET location: /usr/share/dotnet/
The following frameworks were found:
  8.0.33 at [/usr/share/dotnet/shared/Microsoft.NETCore.App]
. Please check the diagnostic logs for more information.`;

/** Older hosts (.NET 6 and before) */
const OLD_HOST_OUTPUT = `It was not possible to find any compatible framework version
The framework 'Microsoft.AspNetCore.App', version '6.0.0' (x64) was not found.
  - The following frameworks were found:
      8.0.1 at [C:\\Program Files\\dotnet\\shared\\Microsoft.AspNetCore.App]`;

describe('a missing .NET runtime', () => {
    it('is found in the host\'s output, with the framework, its version and the app', () => {
        expect(findMissingRuntime(HOST_OUTPUT)).toEqual({
            runtime: '.NET 9.0',
            targetFramework: 'net9.0',
            app: '/tmp/te-rt/test-frameworks/MSTestMtp/bin/Debug/net9.0/MSTestMtp.dll',
        });
    });

    it('is found in vstest.console\'s message about the test host', () => {
        expect(findMissingRuntime(VSTEST_LOG)).toEqual({
            runtime: '.NET 9.0',
            targetFramework: 'net9.0',
            app: '/tmp/te-rt/test-frameworks/MSTestVsTest/bin/Debug/net9.0/testhost.dll',
        });
    });

    it('is found in the older hosts\' wording, and names ASP.NET Core', () => {
        expect(findMissingRuntime(OLD_HOST_OUTPUT)).toEqual({ runtime: 'ASP.NET Core 6.0', targetFramework: 'net6.0' });
    });

    it('names .NET Core 3.1 by its framework netcoreapp3.1', () => {
        expect(findMissingRuntime(HOST_OUTPUT.replace(/9\.0\.0/g, '3.1.0'))?.targetFramework).toBe('netcoreapp3.1');
    });

    it('is not found in other errors', () => {
        expect(findMissingRuntime('The test app ended (exit code 1) before it connected.\nUnhandled exception. System.IO.FileNotFoundException')).toBeUndefined();
        expect(findMissingRuntime('')).toBeUndefined();
        // The framework line alone (a log that lists frameworks) is no failure
        expect(findMissingRuntime("Framework: 'Microsoft.NETCore.App', version '9.0.0' (x64)")).toBeUndefined();
    });

    it('gets a plain message instead of the host\'s output', () => {
        expect(missingRuntimeMessage(`The test app ended (exit code 150) before it connected.\n${HOST_OUTPUT}`)).toBe('net9.0: the .NET 9.0 runtime is not installed');
        expect(missingRuntimeMessage(OLD_HOST_OUTPUT)).toBe('net6.0: the ASP.NET Core 6.0 runtime is not installed');
        expect(missingRuntimeMessage('Build failed')).toBeUndefined();
    });
});
