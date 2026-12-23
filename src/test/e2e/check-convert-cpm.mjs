// Convert to Central Package Management... on the solution (docs/nuget.md#convert-to-central-package-management), on the Contoso sample, whose
// test projects reference Microsoft.NET.Test.Sdk in 17.14.0 (NUnit) and 17.14.1 (xUnit 2):
// - Use the Highest Version: the question lists the differing versions, the preview the new file and the raised version; Convert writes
//   Directory.Packages.props (ManagePackageVersionsCentrally, one PackageVersion per package), no project file keeps a Version, the other
//   attributes stay (Shop.Core's PrivateAssets/ExcludeAssets), the file is under Solution Items, the restore is reported, the NuGet manager
//   says the version is set centrally in Directory.Packages.props
// - a second run refuses: the solution already has a Directory.Packages.props
// - Keep Them as VersionOverride (a fresh copy): Cancel in the preview writes nothing; Convert keeps 17.14.0 as VersionOverride in the NUnit
//   project, which the NuGet manager shows as "(override)"
// Needs the network for the restore (nuget.org), as the other NuGet checks.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowInfo, contextMenu, modal, waitForToast, openNuGetManager, settle, part, check, clearToasts,
} from './lib.mjs';

const MENU = 'Convert to Central Package Management...';
const projectFiles = dir => readdirSync(dir).flatMap(name => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return ['bin', 'obj', '.vscode'].includes(name) ? [] : projectFiles(full);
    return name.endsWith('.csproj') ? [full] : [];
});
const read = file => readFileSync(file, 'utf8');
const versioned = folder => projectFiles(folder).filter(file => /<PackageReference\b[^>]*\sVersion\s*=/.test(read(file)));

async function run(ws, body) {
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await body(win, tree);
    } finally { await app.close(); }
}

const until = async (win, fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await win.waitForTimeout(500); } return false; };

/** The NuGet manager for the solution, Installed tab, the details of a package: the text of the manager */
async function managerDetails(win, id) {
    const manager = await openNuGetManager(win);
    await manager.getByRole('tab', { name: 'Installed' }).click();
    await manager.getByText(/Top-level packages \(\d+\)/).waitFor({ timeout: 90000 });
    await manager.getByText(id, { exact: true }).first().click();
    let text = '';
    await until(win, async () => /Version set centrally|override/i.test(text = await manager.locator('body').innerText({ timeout: 1000 })), 30);
    return text;
}

await part('highest version', async () => {
    const ws = prepareWorkspace({});
    const props = join(ws.folder, 'Directory.Packages.props');
    await run(ws, async (win, tree) => {
        await contextMenu(win, tree, 'Contoso', [MENU]);
        const question = await modal(win, 30);
        check('the question lists the differing versions', !!question && /1 package has different versions/.test(question.text) && /Microsoft\.NET\.Test\.Sdk: 17\.14\.0, 17\.14\.1/.test(question.text), question?.text);
        await question.press('Use the Highest Version');
        const preview = await modal(win, 15);
        check('the preview names the new file and its versions', !!preview && /Directory\.Packages\.props with 15 package versions/.test(preview.text) && /Riok\.Mapperly 4\.3\.1/.test(preview.text), preview?.text);
        check('the preview shows the raised version', /Shop\.Core\.NUnitTests\.csproj: Microsoft\.NET\.Test\.Sdk 17\.14\.0 → 17\.14\.1/.test(preview.text), preview.text);
        await preview.press('Convert');
        check('Directory.Packages.props is written next to the solution', await until(win, () => existsSync(props)), props);
        // The props file is there before its text and before the project files are edited (the conversion writes them one after
        // another; on Windows a check once read the project files before their write, run 49669473479): wait for the edits
        await until(win, () => versioned(ws.folder).length === 0 && /<\/Project>/.test(read(props)));
        const text = existsSync(props) ? read(props) : '';
        check('it turns CPM on and has one PackageVersion per package', /<ManagePackageVersionsCentrally>true<\/ManagePackageVersionsCentrally>/.test(text)
            && (text.match(/<PackageVersion /g) ?? []).length === 15 && /<PackageVersion Include="Microsoft\.NET\.Test\.Sdk" Version="17\.14\.1" \/>/.test(text), text);
        check('no project file keeps a Version on a PackageReference', versioned(ws.folder).length === 0, versioned(ws.folder).join(', '));
        const core = read(join(ws.folder, 'src/Shop.Core/Shop.Core.csproj'));
        check('other attributes stay', /<PackageReference Include="Riok\.Mapperly" PrivateAssets="all" ExcludeAssets="runtime" \/>/.test(core), core);
        check('the file is a solution item', await until(win, () => /<File Path="Directory\.Packages\.props" \/>/.test(read(join(ws.folder, 'Contoso.slnx')))), read(join(ws.folder, 'Contoso.slnx')));
        const toast = await waitForToast(win, /Converted to Central Package Management/, 180);
        const toastText = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
        check('the restore is reported as done', /15 package versions in Directory\.Packages\.props\. The solution restored\./.test(toastText), toastText);
        await expandPath(win, tree, ['Contoso', 'Solution Items']);
        check('the tree shows it under Solution Items', await until(win, async () => !!await rowInfo(tree, 'Directory.Packages.props')));
        await clearToasts(win);

        const details = await managerDetails(win, 'Microsoft.NET.Test.Sdk');
        check('the NuGet manager says the version is set centrally', /Version set centrally in Directory\.Packages\.props/.test(details), details.slice(-800));

        // Again: refused
        await contextMenu(win, tree, 'Contoso', [MENU]);
        const refusal = await modal(win, 30);
        check('a second run refuses: the solution has a Directory.Packages.props', !!refusal && /already has a Directory\.Packages\.props/.test(refusal.text), refusal?.text);
        await refusal?.press('OK').catch(() => win.keyboard.press('Escape'));
    });
});

await part('keep as VersionOverride', async () => {
    const ws = prepareWorkspace({});
    const props = join(ws.folder, 'Directory.Packages.props');
    const nunit = join(ws.folder, 'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj');
    const before = read(nunit);
    await run(ws, async (win, tree) => {
        await contextMenu(win, tree, 'Contoso', [MENU]);
        await (await modal(win, 30)).press('Keep Them as VersionOverride');
        const preview = await modal(win, 15);
        check('the preview lists the kept version', !!preview && /Kept as VersionOverride:[\s\S]*Shop\.Core\.NUnitTests\.csproj: Microsoft\.NET\.Test\.Sdk 17\.14\.0/.test(preview.text), preview?.text);
        await preview.press('Cancel');
        await win.waitForTimeout(1500); // deliberate: Cancel writes nothing, so there is no state to wait for; no file may change after it
        check('Cancel in the preview writes nothing', !existsSync(props) && read(nunit) === before);

        await contextMenu(win, tree, 'Contoso', [MENU]);
        await (await modal(win, 30)).press('Keep Them as VersionOverride');
        await (await modal(win, 15)).press('Convert');
        check('Directory.Packages.props is written', await until(win, () => existsSync(props)));
        // As above: the project files are edited after the props file is there
        const overridden = /<PackageReference Include="Microsoft\.NET\.Test\.Sdk" VersionOverride="17\.14\.0" \/>/;
        check('the NUnit project keeps 17.14.0 as VersionOverride', await until(win, () => overridden.test(read(nunit))), read(nunit));
        const central = /<PackageVersion Include="Microsoft\.NET\.Test\.Sdk" Version="17\.14\.1" \/>/;
        check('the central version is 17.14.1', await until(win, () => existsSync(props) && central.test(read(props))), existsSync(props) ? read(props) : 'no file');
        const toast = await waitForToast(win, /Converted to Central Package Management/, 180);
        check('the restore is reported as done', !!toast && /The solution restored/.test(await toast.innerText()), toast ? await toast.innerText() : 'no toast');
        await clearToasts(win);
        const details = await managerDetails(win, 'Microsoft.NET.Test.Sdk');
        check('the NuGet manager shows the override', /v17\.14\.0 \(override\)/.test(details), details.slice(-1200));
    });
});
