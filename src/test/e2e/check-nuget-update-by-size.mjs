// NuGet manager, Updates tab: each update marked with its size, and Update Patch / Update Minor / Update All (#171), on a copy of
// src/__fixtures__/central-packages/cpm whose packages come from a local feed (cpm-lib.mjs) with patch, minor and major versions:
// - Newtonsoft.Json central 13.0.1 (Override: VersionOverride 13.0.2), feed 13.0.3 and 14.0.0: the row says Major
// - Serilog central 3.1.1, feed 3.2.0: the row says Minor
// - Polly 8.1.0 in Packages.Extra.props (App), 8.0.0 in Legacy.csproj (no CPM), feed 8.1.2
// Update Patch (2) takes Newtonsoft.Json to 13.0.3 (central and the VersionOverride) and App's Polly to 8.1.2, leaves Serilog and Legacy's
// Polly; Update Minor (2) then takes Serilog to 3.2.0 and Legacy's Polly to 8.1.2; Update All (1) takes Newtonsoft.Json to 14.0.0.
import { openSolutionExplorer, openNuGetManager, settle, modal, part, check, clearToasts, toasts } from './lib.mjs';
import { prepareCpm, launch, until, closeEditors, openTab, packageRow, text } from './cpm-lib.mjs';

const cpm = await prepareCpm({
    packages: {
        'Newtonsoft.Json': ['13.0.1', '13.0.2', '13.0.3', '14.0.0'],
        Serilog: ['3.1.1', '3.2.0'],
        Polly: ['8.0.0', '8.1.0', '8.1.2'],
        'Microsoft.SourceLink.GitHub': ['8.0.0'],
        'Humanizer.Core': ['2.14.1'],
    },
});
const { app, win } = await launch(cpm.ws);
const props = () => cpm.read('Directory.Packages.props');
const extra = () => cpm.read('Packages.Extra.props');
const legacy = () => cpm.read('Legacy/Legacy.csproj');
const override = () => cpm.read('Override/Override.csproj');
const files = () => `${props()}\n${extra()}\n${legacy()}\n${override()}`;

/** The manager's buttons whose text starts with the name: 'Update Patch (2)' */
const sizeButton = (manager, name) => manager.getByRole('button', { name: new RegExp(`^${name}( \\(\\d+\\))?$`) });
const buttonText = async (manager, name) => (await sizeButton(manager, name).innerText({ timeout: 1000 }).catch(() => '')).trim();

/** Clicks the button and answers the question about other projects when one comes */
async function press(manager, label) {
    await manager.getByRole('button', { name: label, exact: true }).click();
    const question = await modal(win, 8);
    if (question) await question.press(question.buttons.find(b => /Update All Projects/.test(b)) ?? question.buttons[0]);
}

try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const manager = await openNuGetManager(win);

    await part('each row of Updates names the size of its update in words', async () => {
        await openTab(win, manager, 'Updates');
        check('Newtonsoft.Json is listed', await until(win, async () => (await packageRow(manager, 'Newtonsoft.Json').count()) > 0, 120), (await text(manager)).slice(0, 800));
        const rowText = id => packageRow(manager, id).textContent({ timeout: 1000 }).then(text => text ?? '').catch(() => '');
        check('Newtonsoft.Json 13.0.1 → 14.0.0 says Major', await until(win, async () => /v13\.0\.1 → v14\.0\.0/.test(await rowText('Newtonsoft.Json')) && /Major/.test(await rowText('Newtonsoft.Json')), 60), await rowText('Newtonsoft.Json'));
        check('Serilog 3.1.1 → 3.2.0 says Minor', await until(win, async () => /v3\.1\.1 → v3\.2\.0/.test(await rowText('Serilog')) && /Minor/.test(await rowText('Serilog')), 60), await rowText('Serilog'));
        const title = await packageRow(manager, 'Newtonsoft.Json').locator('.nuget-update-major').getAttribute('title').catch(() => null);
        check('the Major badge has a tooltip', /Major update/.test(title ?? ''), String(title));
        const colour = await packageRow(manager, 'Newtonsoft.Json').locator('.nuget-update-major').evaluate(e => getComputedStyle(e).borderTopColor).catch(() => '');
        check('the Major badge has a coloured frame', !!colour && colour !== 'rgba(0, 0, 0, 0)', colour);
        check('the buttons count: Update Patch (2), Update Minor (3), Update All (3)',
            await until(win, async () => await buttonText(manager, 'Update Patch') === 'Update Patch (2)' && await buttonText(manager, 'Update Minor') === 'Update Minor (3)' && await buttonText(manager, 'Update All') === 'Update All (3)', 30),
            `${await buttonText(manager, 'Update Patch')} / ${await buttonText(manager, 'Update Minor')} / ${await buttonText(manager, 'Update All')}`);
    });

    await part('Update Patch: the newest patch versions only', async () => {
        await press(manager, 'Update Patch (2)');
        check('Newtonsoft.Json 13.0.3 centrally and in the VersionOverride, App\'s Polly 8.1.2',
            await until(win, async () => /Include="Newtonsoft\.Json" Version="13\.0\.3"/.test(props()) && /VersionOverride="13\.0\.3"/.test(override()) && /Include="Polly" Version="8\.1\.2"/.test(extra()), 180), files());
        check('Serilog stays 3.1.1 and Legacy\'s Polly 8.0.0', /Include="Serilog" Version="3\.1\.1"/.test(props()) && /Include="Polly" Version="8\.0\.0"/.test(legacy()), files());
        check('afterwards: Update Patch has nothing left, Update Minor (2)',
            await until(win, async () => await buttonText(manager, 'Update Patch') === 'Update Patch' && await buttonText(manager, 'Update Minor') === 'Update Minor (2)', 180),
            `${await buttonText(manager, 'Update Patch')} / ${await buttonText(manager, 'Update Minor')}`);
        check('no error message', !(await toasts(win)).some(t => /Failed|Could not|Error/.test(t)), JSON.stringify(await toasts(win)));
        await clearToasts(win);
    });

    await part('Update Minor: Serilog 3.2.0 and Legacy\'s Polly 8.1.2, Newtonsoft.Json stays on 13', async () => {
        await press(manager, 'Update Minor (2)');
        check('Serilog 3.2.0, Legacy\'s Polly 8.1.2', await until(win, async () => /Include="Serilog" Version="3\.2\.0"/.test(props()) && /Include="Polly" Version="8\.1\.2"/.test(legacy()), 180), files());
        check('Newtonsoft.Json stays 13.0.3', /Include="Newtonsoft\.Json" Version="13\.0\.3"/.test(props()), props());
        check('afterwards: Update All (1)', await until(win, async () => await buttonText(manager, 'Update All') === 'Update All (1)', 180), await buttonText(manager, 'Update All'));
        await clearToasts(win);
    });

    await part('Update All: the newest version, the major update too', async () => {
        await press(manager, 'Update All (1)');
        check('Newtonsoft.Json 14.0.0 centrally and in the VersionOverride',
            await until(win, async () => /Include="Newtonsoft\.Json" Version="14\.0\.0"/.test(props()) && /VersionOverride="14\.0\.0"/.test(override()), 180), files());
        check('Updates is empty afterwards', await until(win, async () => /No updates available/.test(await text(manager)), 180), (await text(manager)).slice(0, 600));
        check('no error message', !(await toasts(win)).some(t => /Failed|Could not|Error/.test(t)), JSON.stringify(await toasts(win)));
        await clearToasts(win);
        await closeEditors(win);
    });
} finally {
    await app.close();
    cpm.feed.close();
}
