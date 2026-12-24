// Vitest's globalSetup (vitest.config.mts): the tests never read or change the user's dotnet and NuGet state. Before Vitest starts its
// workers (they and every `dotnet` a test starts inherit this environment), HOME and DOTNET_CLI_HOME become a folder of this run
// (deleted at its end): the user's NuGet.Config with its feed credentials, global tools, user secrets and the template cache stay out
// of reach. The package cache is one of the tests (shared by runs, a package downloads once), never the user's; on Windows
// USERPROFILE, APPDATA and LOCALAPPDATA move too (NuGet ignores HOME there). NuGet and Azure Artifacts variables of the environment
// (a cache folder, feed tokens) and the XDG folders go; the user's global tools (~/.dotnet/tools) leave PATH.
// src/test/unit/e2e/checkIsolation.test.ts checks that a test's dotnet sees this HOME. The Playwright checks do the same in
// src/test/e2e/lib.mjs.
const fs = require('fs');
const os = require('os');
const path = require('path');

/** NuGet's folders of the tests (packages, http-cache); on Linux under /var/tmp (/tmp is RAM); SHINOBI_TEST_NUGET names another folder */
const testNuGet = () => process.env.SHINOBI_TEST_NUGET
    ?? (process.platform === 'linux' && fs.existsSync('/var/tmp') ? '/var/tmp/shinobi-test-nuget' : path.join(os.tmpdir(), 'shinobi-test-nuget'));

module.exports = async function isolateHome() {
    if (process.env.SHINOBI_TEST_HOME && process.env.HOME === process.env.SHINOBI_TEST_HOME) return; // --watch: set up already
    const realHome = os.homedir();
    const nuget = testNuGet();
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-test-home-'));
    for (const name of Object.keys(process.env)) {
        if (/^(NUGET_|VSS_NUGET_|XDG_(CONFIG|DATA|CACHE)_HOME$)/i.test(name)) delete process.env[name];
    }
    process.env.HOME = home;
    process.env.DOTNET_CLI_HOME = home;
    process.env.SHINOBI_TEST_HOME = home;
    process.env.NUGET_PACKAGES = path.join(nuget, 'packages');
    process.env.NUGET_HTTP_CACHE_PATH = path.join(nuget, 'http-cache');
    // No dev certificate made by .NET's first run in each new HOME (no test needs one), no banner
    process.env.DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false';
    process.env.DOTNET_NOLOGO = '1';
    if (process.platform === 'win32') {
        process.env.USERPROFILE = home;
        process.env.APPDATA = path.join(home, 'AppData', 'Roaming');
        process.env.LOCALAPPDATA = path.join(home, 'AppData', 'Local');
        fs.mkdirSync(process.env.APPDATA, { recursive: true });
        fs.mkdirSync(process.env.LOCALAPPDATA, { recursive: true });
    }
    const userTools = path.resolve(realHome, '.dotnet', 'tools');
    process.env.PATH = (process.env.PATH ?? '').split(path.delimiter).filter(dir => !dir || path.resolve(dir) !== userTools).join(path.delimiter);
    // Vitest's teardown at the end of the run (process.on('exit') as well: a run stopped with Ctrl+C)
    const remove = () => {
        try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* a dotnet build server still holds a file (Windows) */ }
    };
    process.on('exit', remove);
    return remove;
};
