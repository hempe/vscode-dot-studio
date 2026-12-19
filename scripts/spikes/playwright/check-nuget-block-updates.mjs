// NuGet manager, Block Updates / Allow Updates (right-click a package in Installed or Updates), on a copy of src/__fixtures__/central-packages/cpm
// whose packages come from a local feed (cpm-lib.mjs):
// - the solution's manager > Installed > right-click Serilog (central 3.1.1, used by App and OptOut) > Block Updates: the question names App and
//   OptOut; Directory.Packages.props gets Version="[3.1.1]"; the row gets a lock, the details say it is blocked, Updates no longer lists Serilog;
//   the menu then offers Allow Updates only, which writes 3.1.1 back (Updates lists it again)
// - Legacy's manager (CPM off) > Polly > Block Updates: Legacy.csproj gets Version="[8.0.0]" without a question, its Updates has no Polly
// - Update Selected in the solution's manager with Serilog blocked and Newtonsoft.Json written as [13.0.1,13.0.3): Serilog stays, Newtonsoft.Json
//   goes to 13.0.2 (the newest inside the range, as Visual Studio offers; the list shows "v13.0.1 → v13.0.2"), Polly goes to 8.2.0 in App's
//   Packages.Extra.props while the blocked Legacy keeps [8.0.0]
import { openSolutionExplorer, openNuGetManager, contextMenuOn, settle, modal, part, check, clearToasts } from './lib.mjs';
import { prepareCpm, launch, until, closeEditors, openProjectManager, openTab, packageRow, selectPackage, button, text } from './cpm-lib.mjs';

const cpm = await prepareCpm();
const { app, win } = await launch(cpm.ws);
const props = () => cpm.read('Directory.Packages.props');

/** The labels of a package row's context menu (closed again) */
async function rowMenu(row) {
    await row.click({ button: 'right' });
    const menu = win.locator('.context-view .monaco-menu:visible').first();
    await menu.waitFor({ timeout: 8000 });
    const labels = (await menu.locator('.action-item .action-label').allInnerTexts()).map(label => label.trim()).filter(Boolean);
    await win.keyboard.press('Escape');
    await win.waitForTimeout(300);
    return labels;
}

/** The ids listed on the Updates tab */
const updateIds = async manager => (await manager.locator('[role="option"] span[style*="font-weight: 500"]').allInnerTexts()).map(id => id.trim());

try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('Block Updates on a central version asks, writes [3.1.1], and Allow Updates writes 3.1.1 back', async () => {
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Installed');
        const serilog = packageRow(manager, 'Serilog');
        await serilog.waitFor({ timeout: 60000 });
        const before = await rowMenu(serilog);
        check('a package row\'s menu offers Block Updates, not Allow Updates', before.includes('Block Updates') && !before.includes('Allow Updates'), JSON.stringify(before));

        await contextMenuOn(win, serilog, ['Block Updates']);
        const question = await modal(win, 30);
        check('the question names App and OptOut', !!question && /Block updates of Serilog for every project that uses it\?/.test(question.text) && /App, OptOut/.test(question.text), question?.text);
        await question?.press('Block Updates');
        check('Directory.Packages.props: Version="[3.1.1]"', await until(win, async () => /Include="Serilog" Version="\[3\.1\.1\]"/.test(props()), 60), props());
        check('the row gets a lock', await until(win, async () => await packageRow(manager, 'Serilog').locator('.codicon-lock').count() > 0, 120));
        await selectPackage(win, manager, 'Serilog');
        check('the details say it is blocked', /Updates are blocked: the project writes the exact version \[3\.1\.1\]/.test(await text(manager)), (await text(manager)).slice(0, 800));
        await openTab(win, manager, 'Updates');
        check('Updates no longer lists Serilog (Polly still)', await until(win, async () => { const ids = await updateIds(manager); return ids.includes('Polly') && !ids.includes('Serilog'); }, 60),
            JSON.stringify(await updateIds(manager)));

        await openTab(win, manager, 'Installed');
        const blocked = await rowMenu(packageRow(manager, 'Serilog'));
        check('blocked, the menu offers Allow Updates, not Block Updates', blocked.includes('Allow Updates') && !blocked.includes('Block Updates'), JSON.stringify(blocked));
        await contextMenuOn(win, packageRow(manager, 'Serilog'), ['Allow Updates']);
        const allow = await modal(win, 30);
        check('Allow Updates asks the same way', !!allow && /Allow updates of Serilog for every project that uses it\?/.test(allow.text), allow?.text);
        await allow?.press('Allow Updates');
        check('Directory.Packages.props: Version="3.1.1" again', await until(win, async () => /Include="Serilog" Version="3\.1\.1"/.test(props()), 60), props());
        await openTab(win, manager, 'Updates');
        check('Updates lists Serilog again', await until(win, async () => (await updateIds(manager)).includes('Serilog'), 120), JSON.stringify(await updateIds(manager)));
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('Block Updates in a project without CPM writes [8.0.0] into its project file, without a question', async () => {
        const manager = await openProjectManager(win, tree, 'Legacy');
        await openTab(win, manager, 'Installed');
        const polly = packageRow(manager, 'Polly');
        await polly.waitFor({ timeout: 60000 });
        await contextMenuOn(win, polly, ['Block Updates']);
        check('Legacy.csproj: Version="[8.0.0]"', await until(win, async () => /Include="Polly" Version="\[8\.0\.0\]"/.test(cpm.read('Legacy/Legacy.csproj')), 90), cpm.read('Legacy/Legacy.csproj'));
        check('no question for one project', !(await win.locator('.monaco-dialog-box').isVisible().catch(() => false)));
        await openTab(win, manager, 'Updates');
        check('its Updates has no Polly', await until(win, async () => /No updates available|Updates \(0\)/.test(await text(manager)), 120), (await text(manager)).slice(0, 600));
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('Update Selected skips the blocked, and keeps a range\'s package inside its range', async () => {
        cpm.write('Directory.Packages.props', props()
            .replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="[3.1.1]"')
            .replace('Include="Newtonsoft.Json" Version="13.0.1"', 'Include="Newtonsoft.Json" Version="[13.0.1,13.0.3)"'));
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Updates');
        const listed = async () => { const ids = await updateIds(manager); return ids.includes('Newtonsoft.Json') && ids.includes('Polly') && !ids.includes('Serilog'); };
        check('Updates: Newtonsoft.Json and Polly, no Serilog', await until(win, listed, 120), JSON.stringify(await updateIds(manager)));
        const newtonsoft = await packageRow(manager, 'Newtonsoft.Json').innerText();
        check('Newtonsoft.Json is offered 13.0.2, the newest inside [13.0.1,13.0.3)', /v13\.0\.1 → v13\.0\.2/.test(newtonsoft), newtonsoft);
        await manager.getByText('Select all', { exact: true }).click();
        await button(manager, 'Update Selected (2)').click();
        // A central change that reaches projects that were not selected asks first
        const question = await modal(win, 5);
        if (question) await question.press('Update All Projects');
        check('Newtonsoft.Json: 13.0.2 in Directory.Packages.props', await until(win, async () => /Include="Newtonsoft\.Json" Version="13\.0\.2"/.test(props()), 120), props());
        check('Polly: 8.2.0 in Packages.Extra.props', await until(win, async () => /Include="Polly" Version="8\.2\.0"/.test(cpm.read('Packages.Extra.props')), 60), cpm.read('Packages.Extra.props'));
        check('Serilog stays blocked at [3.1.1]', /Include="Serilog" Version="\[3\.1\.1\]"/.test(props()), props());
        check('the blocked Legacy keeps Polly [8.0.0]', /Include="Polly" Version="\[8\.0\.0\]"/.test(cpm.read('Legacy/Legacy.csproj')), cpm.read('Legacy/Legacy.csproj'));
        await clearToasts(win);
        await closeEditors(win);
    });
} finally {
    await app.close();
    cpm.feed.close();
}
