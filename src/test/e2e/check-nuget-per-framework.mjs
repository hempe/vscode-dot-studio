// #116, packages per target framework, on a copy of src/__fixtures__/multi-target-packages whose packages come from a local feed (cpm-lib.mjs).
// Lib targets net8.0 and the newer framework (net10.0, retargeted to appFramework()), with Serilog 3.1.1 for net8.0 and 4.0.0 for the newer one,
// and Polly 8.0.0 for net8.0 only; App (one framework) has Serilog 4.0.0.
// - the solution manager's Consolidate tab does not list Serilog (Lib's per-framework versions are on purpose)
// - Lib's manager > Installed > Serilog / Polly: a line per framework with its version (Polly: "Not installed" for the newer one)
// - Polly 8.1.0 > Update: only net8.0's reference changes (nothing is added for the newer framework, no unconditional reference)
// - Polly, net8.0 unticked, the newer framework ticked, 8.2.0 > Install: a reference in the newer framework's ItemGroup, net8.0 keeps 8.1.0
// - Updates > Polly > Update Selected: net8.0's reference becomes 8.2.0 where it is; still one reference per framework
// - Serilog, the newer framework unticked > Uninstall: only net8.0's reference goes
// - the solution builds afterwards
import { openSolutionExplorer, settle, part, check, clearToasts, openNuGetManager, appFramework, sh } from './lib.mjs';
import { prepareCpm, launch, until, closeEditors, openProjectManager, openTab, selectPackage, chooseVersion, button, text, packageRow } from './cpm-lib.mjs';

const cpm = await prepareCpm({ fixture: 'multi-target-packages', restore: 'MultiTarget.slnx' });
const modern = appFramework();
const lib = () => cpm.read('Lib/Lib.csproj');
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The PackageReference lines of a package in the ItemGroup of a framework ('' : the ItemGroup without a condition) */
const inGroup = (content, framework, id) => {
    const groups = [...content.matchAll(/<ItemGroup( Condition="'\$\(TargetFramework\)' == '([^']+)'")?>([\s\S]*?)<\/ItemGroup>/g)];
    return groups.filter(group => (group[2] ?? '') === framework).flatMap(group => [...group[3].matchAll(new RegExp(`<PackageReference Include="${esc(id)}" Version="([^"]+)" />`, 'g'))].map(found => found[1]));
};
const references = (content, id) => (content.match(new RegExp(`<PackageReference Include="${esc(id)}"`, 'g')) ?? []).length;

const { app, win } = await launch(cpm.ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const box = (manager, framework) => manager.getByRole('checkbox', { name: `Lib, ${framework}` });
    const setBox = async (manager, framework, on) => {
        const found = box(manager, framework);
        await found.waitFor({ state: 'attached', timeout: 30000 });
        if (await found.evaluate(e => e.checked, undefined, { timeout: 5000 }) !== on) await found.evaluate(e => e.click(), undefined, { timeout: 5000 });
    };
    const lines = async (manager, rows) => until(win, async () => {
        const body = await text(manager);
        return rows.every(([framework, version]) => new RegExp(`${esc(framework)}\\s+${esc(version)}`).test(body));
    }, 60);

    await part('Consolidate leaves per-framework versions alone', async () => {
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Consolidate');
        const body = await text(manager);
        check('Consolidate does not list Serilog (App 4.0.0, Lib 3.1.1 for net8.0 and 4.0.0 for the other)', !/Serilog/.test(body.split(/Select a package|Package Details/)[0]), body.slice(0, 600));
        await closeEditors(win);
    });

    const manager = await openProjectManager(win, tree, 'Lib', 'MultiTarget');

    await part('a line per framework', async () => {
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Serilog');
        check(`Serilog: net8.0 v3.1.1, ${modern} v4.0.0`, await lines(manager, [['net8.0', 'v3.1.1'], [modern, 'v4.0.0']]), (await text(manager)).slice(0, 1500));
        await selectPackage(win, manager, 'Polly');
        check(`Polly: net8.0 v8.0.0, ${modern} Not installed`, await lines(manager, [['net8.0', 'v8.0.0'], [modern, 'Not installed']]), (await text(manager)).slice(0, 1500));
        check('the frameworks that have Polly are ticked, the other is not',
            await until(win, async () => await box(manager, 'net8.0').isChecked({ timeout: 1000 }) && !await box(manager, modern).isChecked({ timeout: 1000 }), 30));
    });

    await part('Update for the framework that has it', async () => {
        const before = lib();
        await chooseVersion(win, manager, '8.1.0');
        await button(manager, 'Update').click();
        check('Lib.csproj: only net8.0\'s Polly is 8.1.0, nothing else changed', await until(win, async () => lib() === before.replace('"Polly" Version="8.0.0"', '"Polly" Version="8.1.0"'), 90), lib());
        check('the list shows net8.0 v8.1.0', await lines(manager, [['net8.0', 'v8.1.0'], [modern, 'Not installed']]), (await text(manager)).slice(0, 1500));
        await clearToasts(win);
    });

    await part('Install for the other framework', async () => {
        await selectPackage(win, manager, 'Polly');
        // The other row first: a project with no row ticked gets its rows that have the package ticked again
        await setBox(manager, modern, true);
        await setBox(manager, 'net8.0', false);
        await chooseVersion(win, manager, '8.2.0');
        await button(manager, 'Install').click();
        check(`Lib.csproj: Polly 8.2.0 in the ${modern} ItemGroup, net8.0 keeps 8.1.0, two references`,
            await until(win, async () => inGroup(lib(), modern, 'Polly').join() === '8.2.0' && inGroup(lib(), 'net8.0', 'Polly').join() === '8.1.0' && references(lib(), 'Polly') === 2, 90), lib());
        check('no Polly without a condition', inGroup(lib(), '', 'Polly').length === 0, lib());
        check('the list shows both versions', await lines(manager, [['net8.0', 'v8.1.0'], [modern, 'v8.2.0']]), (await text(manager)).slice(0, 1500));
        await clearToasts(win);
    });

    await part('Updates: each framework on its own', async () => {
        await openTab(win, manager, 'Updates');
        await packageRow(manager, 'Polly').waitFor({ timeout: 60000 });
        await packageRow(manager, 'Polly').getByRole('checkbox').evaluate(e => e.click(), undefined, { timeout: 5000 });
        await button(manager, 'Update Selected (1)').click();
        check('Lib.csproj: net8.0\'s Polly is 8.2.0 in its own ItemGroup, still one reference per framework',
            await until(win, async () => inGroup(lib(), 'net8.0', 'Polly').join() === '8.2.0' && inGroup(lib(), modern, 'Polly').join() === '8.2.0' && references(lib(), 'Polly') === 2, 90), lib());
        await clearToasts(win);
    });

    await part('Uninstall for one framework', async () => {
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Serilog');
        await setBox(manager, 'net8.0', true);
        await setBox(manager, modern, false);
        await button(manager, 'Uninstall').click();
        check(`Lib.csproj: net8.0's Serilog is gone, ${modern}'s 4.0.0 stays`,
            await until(win, async () => inGroup(lib(), 'net8.0', 'Serilog').length === 0 && inGroup(lib(), modern, 'Serilog').join() === '4.0.0' && /<\/Project>/.test(lib()), 90), lib());
        check('the list shows Serilog for the other framework only', await lines(manager, [['net8.0', 'Not installed'], [modern, 'v4.0.0']]), (await text(manager)).slice(0, 1500));
        await clearToasts(win);
    });

    await part('builds', async () => {
        const out = await sh(cpm.ws, 'dotnet build MultiTarget.slnx --disable-build-servers -nologo -v q 2>&1');
        check('the solution builds with what the manager wrote', /Build succeeded/i.test(out) && !/ error /i.test(out), out.slice(-1500));
    });
} finally { await app.close(); cpm.feed.close(); }
