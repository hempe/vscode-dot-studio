// Add .NET Aspire Orchestrator Support... (1.5 item 2; docs/run-and-debug.md#add-net-aspire-orchestrator-support) on a copy of
// src/__fixtures__/aspire-orchestrator: Shop.Web (dotnet new web), Shop.Worker (dotnet new worker), Shop.Core (a library), net10.0.
// Self-contained: its own HOME and DOTNET_CLI_HOME (the Aspire templates are installed there by the check's own Install click, not in the
// machine's template cache); the Aspire CLI, which an Aspire 17 AppHost needs to build (ASPIRE009), is not on PATH: the check installs it
// through the extension's offer (a global .NET tool, so into DOTNET_CLI_HOME/.dotnet/tools of the work folder, whose folder is not on PATH).
// - the entry is on Shop.Web and Shop.Worker, not on Shop.Core
// - Shop.Web is the startup project with its `http` profile first
// - on Shop.Web: the templates are missing, Install runs `dotnet new install Aspire.ProjectTemplates`; the question names the two projects;
//   Shop.AppHost and Shop.ServiceDefaults appear in the tree and the solution; AppHost.cs registers shop-web by path; Shop.Web references
//   ServiceDefaults and its Program.cs has AddServiceDefaults() and MapDefaultEndpoints(); the startup project is "Shop.AppHost: https"
//   (not the http profile Shop.Web had); the missing Aspire CLI is offered as a global .NET tool (Install Globally only, the AppHost's
//   version 17.0.2); after the install it is in DOTNET_CLI_HOME/.dotnet/tools and Build on Shop.AppHost (a task) finds it: no ASPIRE009
// - on Shop.Worker: no question, no new project; registered after shop-web, AddServiceDefaults() only; the startup project stays
// - on Shop.Web again: "was registered ... already", nothing changes
// - Add > New Project... on the solution lists the Aspire templates the install brought (AppHost, ServiceDefaults)
// - not on Shop.AppHost or Shop.ServiceDefaults
// - `dotnet build Shop.slnx` (with that Aspire CLI on PATH) passes
// Needs the .NET 10 SDK and nuget.org (templates, the CLI tool, the packages of the new projects). Linux and Windows.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { userInfo } from 'node:os';
import { delimiter, join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, menuLabels, pickQuick, quickInput, rowByName, modal, waitForToast,
    clearToasts, isolateHome, sh, settle, part, check, terminalText, findFrame, closeActiveEditor,
} from './lib.mjs';

// In the project's Add submenu, as in Visual Studio
const ENTRY = '.NET Aspire Orchestrator Support...';
const ws = prepareFixture('aspire-orchestrator');
const home = isolateHome(ws);
process.env.DOTNET_CLI_HOME = home;
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
// An `aspire` of the machine on PATH would hide the missing-CLI hint
process.env.PATH = process.env.PATH.split(delimiter).filter(dir => !['aspire', 'aspire.exe'].some(exe => existsSync(join(dir, exe)))).join(delimiter);
// Where `dotnet tool install -g` puts it with this DOTNET_CLI_HOME
const cliDir = join(home, '.dotnet', 'tools');
// Windows: the shim of Aspire.Cli 17.0.2 is aspire.cmd (CI run 50670671674), not aspire.exe
const cliFiles = process.platform === 'win32' ? ['aspire.exe', 'aspire.cmd'].map(name => join(cliDir, name)) : [join(cliDir, 'aspire')];

/** The extension's log of this run (all its files, in the profile's logs folder) */
const extensionLog = () => {
    const files = [];
    const walk = dir => { for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) { const full = join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (/shinobi/i.test(full) && entry.name.endsWith('.log')) files.push(full); } };
    walk(join(ws.work, 'profile', 'logs'));
    return files.map(file => readFileSync(file, 'utf8')).join('\n');
};
const read = file => existsSync(join(ws.folder, file)) ? readFileSync(join(ws.folder, file), 'utf8') : '';

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const toastText = async () => JSON.stringify(await win.locator('.notification-toast').allInnerTexts());
    const status = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
    const startup = async () => (await status.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    await expandPath(win, tree, ['Shop']);
    await settle(win, tree);

    await part('menus', async () => {
        // Each row's menu once its project is read (a slow runner: Windows CI run 50831064791 missed it on Shop.Worker); the labels in the message
        const hasEntry = async name => {
            let labels = [];
            for (let i = 0; i < 3 && !(labels = await menuLabels(win, tree, name, 'Add')).includes(ENTRY); i++) await win.waitForTimeout(3000);
            return labels;
        };
        const web = await hasEntry('Shop.Web');
        check('Shop.Web has the entry', web.includes(ENTRY), JSON.stringify(web));
        const worker = await hasEntry('Shop.Worker');
        check('Shop.Worker has the entry', worker.includes(ENTRY), JSON.stringify(worker));
        const core = await menuLabels(win, tree, 'Shop.Core', 'Add');
        check('Shop.Core (a library) has not', core.length > 0 && !core.includes(ENTRY), JSON.stringify(core));
    });

    await part('Shop.Web as startup project with http', async () => {
        await contextMenu(win, tree, 'Shop.Web', ['Set as Startup Project']);
        if (await quickInput(win, 5)) await pickQuick(win, /^http\b/);
        check('the startup project is "Shop.Web: http"', await until(async () => await startup() === 'Shop.Web: http'), await startup());
    });

    await part('the first project: templates, AppHost, ServiceDefaults', async () => {
        await contextMenu(win, tree, 'Shop.Web', ['Add', ENTRY]);
        const install = await modal(win, 60);
        check('the missing templates are offered for install', install?.text.includes('dotnet new install Aspire.ProjectTemplates') && install.buttons.includes('Install'), install?.text);
        await install?.press('Install');
        const question = await modal(win, 300);
        check('the question names Shop.Web and the two new projects', !!question && /Add \.NET Aspire orchestration to Shop\.Web\?/.test(question.text)
            && question.text.includes('Shop.AppHost and Shop.ServiceDefaults'), question?.text);
        await question?.press('Add');
        const done = await waitForToast(win, /Shop\.Web is registered in Shop\.AppHost and uses Shop\.ServiceDefaults/, 300);
        check('it says Shop.Web is registered', !!done, await toastText());
        check('the templates went into the isolated DOTNET_CLI_HOME', existsSync(join(home, '.templateengine')));

        await settle(win, tree);
        check('the tree shows Shop.AppHost', await until(async () => await rowByName(tree, 'Shop.AppHost').count() > 0));
        check('the tree shows Shop.ServiceDefaults', await rowByName(tree, 'Shop.ServiceDefaults').count() > 0);
        const slnx = read('Shop.slnx');
        check('both are in Shop.slnx', slnx.includes('Shop.AppHost/Shop.AppHost.csproj') && slnx.includes('Shop.ServiceDefaults/Shop.ServiceDefaults.csproj'), slnx);
        const appHostCs = read('Shop.AppHost/AppHost.cs');
        check('AppHost.cs registers shop-web by path', /builder\.AddDotnetProject\("shop-web", "\.\.\/Shop\.Web\/Shop\.Web\.csproj"\);\s+builder\.Build\(\)\.Run\(\);/.test(appHostCs), appHostCs);
        check('Shop.Web references ServiceDefaults', /<ProjectReference Include="[.\\/]+Shop\.ServiceDefaults[\\/]Shop\.ServiceDefaults\.csproj"/.test(read('Shop.Web/Shop.Web.csproj')), read('Shop.Web/Shop.Web.csproj'));
        const program = read('Shop.Web/Program.cs');
        check('Shop.Web/Program.cs calls AddServiceDefaults() after CreateBuilder and MapDefaultEndpoints() before Run',
            /CreateBuilder\(args\);\s+builder\.AddServiceDefaults\(\);[\s\S]*app\.MapDefaultEndpoints\(\);\s+app\.Run\(\);/.test(program), program);
        check('the startup project is "Shop.AppHost: https" (the AppHost\'s first profile, not Shop.Web\'s http)', await until(async () => await startup() === 'Shop.AppHost: https', 30), await startup());
        const offer = await modal(win, 30);
        check('the missing Aspire CLI is offered as a global .NET tool in the AppHost\'s version, Install Globally only',
            !!offer && offer.text.includes('dotnet tool install -g Aspire.Cli --version 17.0.2') && offer.text.includes('get.aspire.dev')
            && offer.buttons.includes('Install Globally') && !offer.buttons.includes('Install for this Repository'), JSON.stringify(offer && { text: offer.text, buttons: offer.buttons }));
        await offer?.press('Install Globally');
        check('it says the Aspire CLI is installed', !!await waitForToast(win, /The Aspire CLI is installed as a global \.NET tool; Shop\.AppHost builds with it now/, 300), await toastText());
        // Where `dotnet tool install -g` put it, and what the extension saw (its log names the folder it put on PATH)
        const listed = await sh(ws, 'dotnet tool list -g 2>&1');
        console.log(`      dotnet tool list -g: ${listed.replace(/\s+/g, ' ').trim()}`);
        for (const dir of [cliDir, join(userInfo().homedir, '.dotnet', 'tools')]) {
            console.log(`      ${dir}: ${existsSync(dir) ? JSON.stringify(readdirSync(dir)) : 'missing'}`);
        }
        const logged = extensionLog().split(/\r?\n/).filter(line => /Aspire CLI|put on PATH/.test(line)).join(' | ');
        console.log(`      the extension: ${logged || '(nothing logged)'}`);
        check('the extension put that folder on PATH (for its terminals and tasks)', logged.toLowerCase().includes(`${cliDir} put on path`.toLowerCase()), logged);
        check('dotnet tool list -g lists aspire.cli 17.0.2', /aspire\.cli\s+17\.0\.2\s+aspire/i.test(listed), listed);
        check('the Aspire CLI is in DOTNET_CLI_HOME/.dotnet/tools', cliFiles.some(file => existsSync(file)));
        await clearToasts(win);
    });

    await part('a second project is only registered', async () => {
        const projectsBefore = read('Shop.slnx').match(/<Project /g)?.length;
        await contextMenu(win, tree, 'Shop.Worker', ['Add', ENTRY]);
        const done = await waitForToast(win, /Shop\.Worker is registered in Shop\.AppHost and uses Shop\.ServiceDefaults/, 120);
        check('it says Shop.Worker is registered, without a question', !!done && !await win.locator('.monaco-dialog-box').isVisible().catch(() => false), await toastText());
        check('no new project', read('Shop.slnx').match(/<Project /g)?.length === projectsBefore, read('Shop.slnx'));
        const appHostCs = read('Shop.AppHost/AppHost.cs');
        check('AppHost.cs registers shop-worker after shop-web', /"shop-web"[\s\S]*builder\.AddDotnetProject\("shop-worker", "\.\.\/Shop\.Worker\/Shop\.Worker\.csproj"\);\s+builder\.Build\(\)/.test(appHostCs), appHostCs);
        const program = read('Shop.Worker/Program.cs');
        check('Shop.Worker/Program.cs calls AddServiceDefaults() and no MapDefaultEndpoints()', /builder\.AddServiceDefaults\(\);/.test(program) && !/MapDefaultEndpoints/.test(program), program);
        check('the startup project stays "Shop.AppHost: https"', await startup() === 'Shop.AppHost: https', await startup());
        await clearToasts(win);
    });

    await part('again on a registered project: not added twice', async () => {
        const appHostBefore = read('Shop.AppHost/AppHost.cs');
        const projectBefore = read('Shop.Web/Shop.Web.csproj');
        const programBefore = read('Shop.Web/Program.cs');
        await contextMenu(win, tree, 'Shop.Web', ['Add', ENTRY]);
        check('it says Shop.Web was registered already', !!await waitForToast(win, /Shop\.Web was registered in Shop\.AppHost already; it uses Shop\.ServiceDefaults/, 60), await toastText());
        check('AppHost.cs, Shop.Web.csproj and Program.cs are unchanged', read('Shop.AppHost/AppHost.cs') === appHostBefore && read('Shop.Web/Shop.Web.csproj') === projectBefore
            && read('Shop.Web/Program.cs') === programBefore, read('Shop.AppHost/AppHost.cs'));
        await clearToasts(win);
    });

    await part('Add > New Project... lists the Aspire templates the install brought', async () => {
        await contextMenu(win, tree, 'Shop', ['Add', 'New Project...']);
        const wiz = await findFrame(win, /Add New Project/, 60);
        await wiz?.getByPlaceholder('Search templates').fill('Aspire');
        const names = () => wiz.locator('[role=listbox] [role=option]').allInnerTexts();
        check('the wizard lists the Aspire templates (AppHost, ServiceDefaults)', !!wiz && await until(async () => {
            const found = (await names()).map(name => name.replace(/\s+/g, ' '));
            return found.some(name => /Aspire.*App ?Host/i.test(name)) && found.some(name => /Aspire.*Service ?Defaults/i.test(name));
        }), wiz ? JSON.stringify(await names()) : 'no wizard');
        await closeActiveEditor(win);
    });

    await part('Build of the AppHost finds the new Aspire CLI', async () => {
        // The task's terminal gets the tools folder through the extension's environment variable collection: VS Code's PATH lacks it
        await contextMenu(win, tree, 'Shop.AppHost', ['Build']);
        const ended = await until(async () => /Build succeeded|ASPIRE009|error|Terminal will be reused|press any key/i.test(await terminalText(win)), 300);
        const text = (await terminalText(win)).replace(/\s+/g, ' ');
        check('Build on Shop.AppHost passes (no ASPIRE009)', ended && /Build succeeded|0 Error\(s\)/.test(text) && !/ASPIRE009/.test(text), text.slice(-1500));
    });

    await part('not on the AppHost or ServiceDefaults', async () => {
        const appHost = await menuLabels(win, tree, 'Shop.AppHost', 'Add');
        check('Shop.AppHost has no entry', appHost.length > 0 && !appHost.includes(ENTRY), JSON.stringify(appHost));
        const defaults = await menuLabels(win, tree, 'Shop.ServiceDefaults', 'Add');
        check('Shop.ServiceDefaults has no entry', defaults.length > 0 && !defaults.includes(ENTRY), JSON.stringify(defaults));
    });

    await part('the solution builds', async () => {
        process.env.PATH = `${cliDir}${delimiter}${process.env.PATH}`;
        const build = await sh(ws, 'dotnet build Shop.slnx 2>&1');
        check('dotnet build Shop.slnx (with the Aspire CLI) passes', /Build succeeded/.test(build) && !/\berror\b/i.test(build.replace(/0 Error\(s\)/, '')), build.slice(-1500));
    });
} finally {
    await app.close().catch(() => {});
    console.log(`work folder: ${ws.work}`);
}
