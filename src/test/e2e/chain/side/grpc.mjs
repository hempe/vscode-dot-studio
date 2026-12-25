// Side tour S-grpc: gRPC references (docs/connected-services.md, "gRPC") on copies of src/__fixtures__/grpc (Client, Consumer with three
// references, Web, shared/greet.proto). Moved here from check-grpc.mjs (lift and shift: each part a step, each check() a ctx.record):
// - the tree: Consumer's Connected Services (plug icon) above Dependencies with greet.proto (Client), money.proto (None), remote.proto
//   (Client); double-click and Enter open the file; Client and Web have none; a Protobuf item written by hand brings the node, Server ->
//   Both relabels it; a WCF reference folder lists first
// - Add gRPC reference from a file (Client): the kinds WCF and gRPC; the item with Link, the packages; the tree; dotnet build generates
//   GreeterClient; the same file again: already; removing the last reference takes Connected Services away
// - from a URL in a web project; a download that fails; an HTML page refused; Cancel on the download; the package source unreachable,
//   then reachable again; under Central Package Management the versions go to Directory.Packages.props
// - Update and Remove (Consumer); an older Google.Protobuf: Raise, Cancel, and under Central Package Management
//
// Fixtures -> how they enter the chain: `fixture:grpc`. The check began each part (and each of its windows on a new copy) on a fresh copy:
// here each part's prepareFixture('grpc', ...) puts the workspace back to the side tour's start (helpers/p9.mjs backToStart: tracked
// files as they were, added ones removed; bin and obj stay) and writes the part's extra files, in the one window. The check's isolateHome
// is the side tour's own HOME (`ownHome`): the part that takes the package source away writes the NuGet.Config below it and puts nuget.org
// back at its end, also when it fails.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { exec } from 'node:child_process';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { homeEnv, recorded } from '../steps-lib.mjs';
import { backToStart, menuQuickPick, startServer, toastText } from '../helpers/p9.mjs';

const GITHUB_PROTO = 'https://raw.githubusercontent.com/grpc/grpc-dotnet/master/examples/Greeter/Proto/greet.proto';
const repo = resolve(import.meta.dirname, '../../../../..');
const ONLINE = '<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" />\n  </packageSources>\n</configuration>\n';

/** What the check's parts used from its setup and lib.mjs, for one step: its withWindow runs in the side tour's one window */
async function scope(ctx) {
    const L = ctx.L;
    const win = ctx.win;
    const until = (fn, seconds = 20) => ctx.waitFor(fn, seconds);
    const home = join(ctx.ws.work, 'home');
    return {
        ...L, GITHUB_PROTO, repo,
        read: (ws, p) => readFileSync(join(ws.folder, p), 'utf8'),
        toastsText: () => toastText(ctx),
        /** The check's fresh copy of the fixture: the workspace back to the side tour's start, then the part's extra files */
        prepareFixture: (name, settings = {}, files = {}) => {
            backToStart(ctx);
            for (const [path, text] of Object.entries(files)) {
                mkdirSync(join(ctx.at(path), '..'), { recursive: true });
                writeFileSync(ctx.at(path), text);
            }
            return ctx.ws;
        },
        /** The check's window on that copy: the side tour's window, the Solution Explorer collapsed to the solution first */
        withWindow: async (ws, fn) => {
            await L.runCommand(win, 'View: Close All Editors').catch(() => {});
            const tree = await ctx.tree();
            await L.settle(win, tree, 1500, 30000);
            // The rows one level below the nth row of that name
            const below = async (name, nth = 0) => {
                const rows = await tree.locator('.tree-node').evaluateAll(l => l.map(e => ({ name: e.textContent.trim(), depth: parseFloat(getComputedStyle(e).paddingLeft) || 0 })));
                const at = rows.map((r, i) => r.name === name ? i : -1).filter(i => i >= 0)[nth] ?? -1;
                const out = [];
                for (let i = at + 1; at >= 0 && i < rows.length && rows[i].depth > rows[at].depth; i++) if (rows[i].depth === rows[at + 1].depth) out.push(rows[i].name);
                return out;
            };
            await fn({ win, tree, until, below });
        },
        // Adds a gRPC reference through the menu: the project, file or url, what to generate (undefined: the preselected first)
        addGrpc: async (w, tree, project, source, services) => {
            await menuQuickPick(L, w, L.rowByName(tree, project), ['Add', 'Service Reference...'], /^gRPC/);
            await L.pickQuick(w, /^gRPC/);
            if (source.file) {
                await L.pickQuick(w, /Browse for \.proto File/);
                await L.answerFileDialog(w, source.file);
            } else {
                await L.pickQuick(w, /Enter URL/);
                await L.answerInputBox(w, source.url);
            }
            const items = await L.quickItems(w);
            if (services) await L.pickQuick(w, new RegExp(`^${services}\\b`)); else await w.keyboard.press('Enter');
            return items;
        },
        /** A shell command in the workspace with the side tour's HOME (lib.mjs sh) */
        sh: async (ws, command) => {
            try { return (await promisify(exec)(command, { cwd: ws.folder, encoding: 'utf8', env: homeEnv(ctx) })).stdout; } catch (e) { return `${e.stdout ?? ''}${e.stderr ?? ''}`; }
        },
        isolateHome: () => home,
    };
}

export default {
    id: 'S-grpc', title: 'gRPC references: the tree, added from a file and a URL, failures and offline packages, Central Package Management, update, remove, an older Google.Protobuf',
    from: 'fixture:grpc',
    leaves: 'the fixture as at the start with Web\'s older Google.Protobuf raised under Central Package Management',
    launch: { ownHome: true },
    steps: [
        {
            id: 'S-grpc.1', title: "The tree: Consumer's Connected Services with its three gRPC references; a hand-written <Protobuf> item, Server -> Both; a WCF reference folder lists first", budget: 360,
            tour: { do: "Expand **Grpc > Consumer > Connected Services**; double-click greet.proto, Enter on money.proto; add a <Protobuf> item to Client.csproj by hand, change it to Both; copy a WCF reference into Consumer.", expect: "Connected Services (plug icon) above Dependencies lists greet.proto (Client), money.proto (None), remote.proto (Client); the files open; Client gets the node, relabelled without a reload; the WCF reference comes first.", doc: 'docs/connected-services.md#grpc' },
            run: async ctx => {
                const { prepareFixture, withWindow, addGrpc, sh, isolateHome, read, toastsText, GITHUB_PROTO, repo, expandPath, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, runCommand, userNuGetConfig, settle } = await scope(ctx);
                const ws = prepareFixture('grpc');
                await withWindow(ws, async ({ win, tree, until, below }) => {
                    await expandPath(win, tree, ['Grpc', 'Consumer']);
                    await settle(win, tree);
                    const consumer = await below('Consumer');
                    ctx.record('consumer-starts-with-connected-services-then', consumer[0] === 'Connected Services' && consumer[1] === 'Dependencies', JSON.stringify(consumer));
                    const connected = (await rowsNamed(tree, 'Connected Services'))[0].locator;
                    ctx.record('with-the-plug-icon', await connected.locator('.codicon-plug, [class*="plug"]').count() > 0 || /plug/.test(await connected.innerHTML()));
                    await expandPath(win, tree, ['Connected Services']);
                    const listed = ['greet.proto (Client)', 'money.proto (None)', 'remote.proto (Client)'];
                    ctx.record('it-lists-greet-proto-client-money', await until(async () => JSON.stringify(await below('Connected Services')) === JSON.stringify(listed), 30), JSON.stringify(await below('Connected Services')));
                    await (await rowsNamed(tree, 'greet.proto (Client)'))[0].locator.dblclick();
                    ctx.record('double-click-opens-greet-proto', await until(async () => (await editorTabs(win)).includes('greet.proto'), 10), JSON.stringify(await editorTabs(win)));
                    await runCommand(win, 'View: Close All Editors');
                    await win.waitForTimeout(800);
                    await (await rowsNamed(tree, 'money.proto (None)'))[0].locator.click();
                    await win.waitForTimeout(500);
                    await win.keyboard.press('Enter');
                    ctx.record('enter-opens-money-proto', await until(async () => (await editorTabs(win)).includes('money.proto'), 10), JSON.stringify(await editorTabs(win)));
                    await expandPath(win, tree, ['Client', 'Web']);
                    await settle(win, tree);
                    ctx.record('client-and-web-have-no-connected', !(await below('Client')).includes('Connected Services') && !(await below('Web')).includes('Connected Services'), JSON.stringify([await below('Client'), await below('Web')]));
                    const client = join(ws.folder, 'Client/Client.csproj');
                    writeFileSync(client, readFileSync(client, 'utf8').replace('</Project>', '  <ItemGroup>\n    <Protobuf Include="..\\shared\\greet.proto" GrpcServices="Server" />\n  </ItemGroup>\n\n</Project>'));
                    ctx.record('a-protobuf-item-written-by-hand', await until(async () => (await below('Client')).includes('Connected Services'), 40), JSON.stringify(await below('Client')));
                    // Client comes before Consumer in the tree: its Connected Services is the first of the two
                    const clientConnected = (await rowsNamed(tree, 'Connected Services'))[0]?.locator;
                    if (clientConnected) { await clientConnected.locator('.expand-icon').first().click(); await win.waitForTimeout(800); }
                    ctx.record('listing-greet-proto-server', await until(async () => (await rowsNamed(tree, 'greet.proto (Server)')).length === 1, 10));
                    writeFileSync(client, readFileSync(client, 'utf8').replace('GrpcServices="Server"', 'GrpcServices="Both"'));
                    ctx.record('server-both-relabels-it-without-a', await until(async () => (await rowsNamed(tree, 'greet.proto (Both)')).length === 1, 40));
                    cpSync(join(repo, 'src/__fixtures__/service-references/CardService/Connected Services/CardOperations'), join(ws.folder, 'Consumer/Connected Services/CardOperations'), { recursive: true });
                    // Once the folder exists, the node is that folder: it shows collapsed that once (roadmap, Not Planned); open it
                    const consumerConnected = async () => (await rowsNamed(tree, 'Connected Services'))[1]?.locator;
                    const isOpen = async locator => locator.locator('.expand-icon').first().evaluate(e => !e.style.transform.includes('rotate(0deg)')).catch(() => false);
                    const firstWcf = async () => (await below('Connected Services', 1))[0] === 'CardOperations';
                    let wcf = false;
                    for (let i = 0; i < 40 && !wcf; i++) {
                        const node = await consumerConnected();
                        if (node && !await isOpen(node)) { await node.locator('.expand-icon').first().click(); await win.waitForTimeout(1000); }
                        wcf = await firstWcf();
                        if (!wcf) await win.waitForTimeout(500); // deliberate: the pause of the polling loop above (until the WCF folder is listed first)
                    }
                    ctx.record('with-a-wcf-reference-folder-in', wcf && (await below('Connected Services', 1)).slice(1).join('|') === 'greet.proto (Client)|money.proto (None)|remote.proto (Client)', JSON.stringify(await below('Connected Services', 1)));
                });
            },
            expect: recorded(['consumer-starts-with-connected-services-then', 'with-the-plug-icon', 'it-lists-greet-proto-client-money', 'double-click-opens-greet-proto', 'enter-opens-money-proto', 'client-and-web-have-no-connected', 'a-protobuf-item-written-by-hand', 'listing-greet-proto-server', 'server-both-relabels-it-without-a', 'with-a-wcf-reference-folder-in']),
        },
        {
            id: 'S-grpc.2', title: "Add > Service Reference... > gRPC from a file on Client: the packages, the tree, the generated client; the same file again; Remove", budget: 900,
            tour: { do: "On **Client**: **Add > Service Reference...**, **gRPC**, **Browse for .proto File** shared/greet.proto, Client; build; add it again; **Remove gRPC Reference**.", expect: "The Protobuf item with Link=\"Protos\\greet.proto\", Google.Protobuf, Grpc.Net.ClientFactory and Grpc.Tools; Connected Services and the linked file in the tree; GreeterClient generated; \"already\"; Remove asks and takes Connected Services away.", doc: 'docs/connected-services.md#grpc' },
            run: async ctx => {
                const { prepareFixture, withWindow, addGrpc, sh, isolateHome, read, toastsText, GITHUB_PROTO, repo, expandPath, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, runCommand, userNuGetConfig, settle } = await scope(ctx);
                const ws = prepareFixture('grpc');
                await withWindow(ws, async ({ win, tree, until, below }) => {
                    await expandPath(win, tree, ['Grpc', 'Client']);
                    await settle(win, tree);
                    const kinds = await menuQuickPick(ctx.L, win, ctx.L.rowByName(tree, 'Client'), ['Add', 'Service Reference...'], /^gRPC/);
                    ctx.record('add-service-reference-offers-wcf-web', kinds.some(k => /^WCF Web Service/.test(k)) && kinds.some(k => /^gRPC/.test(k)), JSON.stringify(kinds));
                    await pickQuick(win, /^WCF Web Service/);
                    const wsdl = await quickItems(win);
                    ctx.record('wcf-goes-on-to-the-wsdl', wsdl.some(k => /Browse for WSDL File/.test(k)), JSON.stringify(wsdl));
                    await win.keyboard.press('Escape');
                    await win.locator('.quick-input-widget').waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
                    await win.waitForTimeout(500); // deliberate: lets the closed quick pick settle before the next Add Service Reference (input)
                    const services = await addGrpc(win, tree, 'Client', { file: join(ws.folder, 'shared/greet.proto') });
                    ctx.record('what-to-generate-has-client-preselected', /^Client\b/.test(services[0] ?? ''), JSON.stringify(services));
                    ctx.record('the-reference-is-added', !!await waitForToast(win, /gRPC reference greet\.proto added \(Client\)/, 240), await toastsText(win));
                    const xml = read(ws, 'Client/Client.csproj');
                    ctx.record('client-csproj-gets-the-protobuf-item', /<Protobuf Include="\.\.\\shared\\greet\.proto" GrpcServices="Client" Link="Protos\\greet\.proto" \/>/.test(xml), xml);
                    ctx.record('and-google-protobuf-grpc-net-clientfactory', /Include="Google\.Protobuf"/.test(xml) && /Include="Grpc\.Net\.ClientFactory"/.test(xml) && /Include="Grpc\.Tools"[\s\S]{0,200}PrivateAssets/.test(xml), xml);
                    await clearToasts(win);
                    ctx.record('the-tree-shows-connected-services-greet', await until(async () => (await below('Client')).includes('Connected Services'), 30));
                    await expandPath(win, tree, ['Connected Services', 'Protos']);
                    await settle(win, tree);
                    ctx.record('and-protos-greet-proto-with-the', (await rowsNamed(tree, 'greet.proto (Client)')).length === 1 && await (await rowsNamed(tree, 'greet.proto'))[0]?.locator.locator('.link-overlay').count() === 1);
                    const build = await sh(ws, 'dotnet build Client/Client.csproj -nologo');
                    const generated = (dir => { const out = []; const walk = d => { for (const e of readdirSync(d)) { const f = join(d, e); if (statSync(f).isDirectory()) walk(f); else if (/Grpc\.cs$/.test(e)) out.push(f); } }; if (existsSync(dir)) walk(dir); return out; })(join(ws.folder, 'Client/obj'));
                    ctx.record('dotnet-build-generates-greeterclient', generated.some(f => /GreeterClient/.test(readFileSync(f, 'utf8'))), build.slice(-400));
                    await addGrpc(win, tree, 'Client', { file: join(ws.folder, 'shared/greet.proto') }, 'Client');
                    ctx.record('adding-the-same-file-again-says', !!await waitForToast(win, /already/i, 60), await toastsText(win));
                    await clearToasts(win);
                    await contextMenuOn(win, (await rowsNamed(tree, 'greet.proto (Client)'))[0].locator, ['Remove gRPC Reference']);
                    const ask = await modal(win);
                    ctx.record('remove-asks-first', !!ask && /Remove the gRPC reference 'greet\.proto'/.test(ask.text), ask?.text);
                    if (ask) await ask.press('Remove');
                    ctx.record('removing-the-last-reference-takes-connected', await until(async () => !(await below('Client')).includes('Connected Services') && !/<Protobuf/.test(read(ws, 'Client/Client.csproj')), 30), JSON.stringify(await below('Client')));
                });
            },
            expect: recorded(['add-service-reference-offers-wcf-web', 'wcf-goes-on-to-the-wsdl', 'what-to-generate-has-client-preselected', 'the-reference-is-added', 'client-csproj-gets-the-protobuf-item', 'and-google-protobuf-grpc-net-clientfactory', 'the-tree-shows-connected-services-greet', 'and-protos-greet-proto-with-the', 'dotnet-build-generates-greeterclient', 'adding-the-same-file-again-says', 'remove-asks-first', 'removing-the-last-reference-takes-connected']),
        },
        {
            id: 'S-grpc.3', title: "gRPC from a URL in a web project; a failed download, an HTML page, Cancel; the package source away and back; Central Package Management", budget: 1800,
            tour: { do: "On **Web**: add the greet.proto URL from GitHub; then an address that does not answer, one that sends an HTML page, a slow one cancelled; take the package source away and add on Client, then bring it back and add again; under Central Package Management add on Web.", expect: "Both preselected, Protos/greet.proto with <SourceUrl>, only Grpc.AspNetCore; each failure says why and changes nothing; offline the item is written and the packages failed, online again only the packages are added; under CPM the version goes to Directory.Packages.props.", doc: 'docs/connected-services.md#grpc' },
            run: async ctx => {
                const { prepareFixture, withWindow, addGrpc, sh, isolateHome, read, toastsText, GITHUB_PROTO, repo, expandPath, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, runCommand, userNuGetConfig, settle } = await scope(ctx);
                const html = await startServer((req, res) => {
                    if (req.url.startsWith('/slow')) { setTimeout(() => { res.end('syntax = "proto3";\n'); }, 60000); return; }
                    res.setHeader('content-type', 'text/html');
                    res.end('<!DOCTYPE html><html><body><form>Sign in</form></body></html>');
                });
                const ws = prepareFixture('grpc');
                const home = isolateHome(ws);
                try {
                await withWindow(ws, async ({ win, tree, until }) => {
                    await expandPath(win, tree, ['Grpc', 'Web']);
                    await settle(win, tree);
                    const services = await addGrpc(win, tree, 'Web', { url: GITHUB_PROTO });
                    ctx.record('in-a-web-project-both-is', /^Both\b/.test(services[0] ?? ''), JSON.stringify(services));
                    ctx.record('the-reference-is-added', !!await waitForToast(win, /gRPC reference greet\.proto added \(Both\)/, 240), await toastsText(win));
                    const xml = read(ws, 'Web/Web.csproj');
                    ctx.record('web-protos-greet-proto-is-downloaded', existsSync(join(ws.folder, 'Web/Protos/greet.proto')) && /syntax/.test(read(ws, 'Web/Protos/greet.proto')));
                    ctx.record('the-item-has-sourceurl', new RegExp(`<SourceUrl>${GITHUB_PROTO.replace(/[.]/g, '\\.')}</SourceUrl>`).test(xml), xml);
                    ctx.record('only-grpc-aspnetcore-is-added', (xml.match(/<PackageReference /g) ?? []).length === 1 && /Include="Grpc\.AspNetCore"/.test(xml), xml);
                    await clearToasts(win);
                    const before = read(ws, 'Web/Web.csproj');
                    const proto = read(ws, 'Web/Protos/greet.proto');

                    await addGrpc(win, tree, 'Web', { url: 'http://127.0.0.1:9/missing.proto' }, 'Both');
                    const failed = await waitForToast(win, /could not be downloaded/, 60);
                    ctx.record('a-download-that-fails-says-so', !!failed && /Show Output/.test(await failed.innerText()), await toastsText(win));
                    ctx.record('and-the-project-is-unchanged', read(ws, 'Web/Web.csproj') === before);
                    await clearToasts(win);

                    // A Protos/greet.proto on disk that is not a reference (Client): the HTML answer is refused and the file stays
                    mkdirSync(join(ws.folder, 'Client/Protos'), { recursive: true });
                    writeFileSync(join(ws.folder, 'Client/Protos/greet.proto'), 'syntax = "proto3";\n// mine\n');
                    const clientBefore = read(ws, 'Client/Client.csproj');
                    await expandPath(win, tree, ['Client']);
                    await addGrpc(win, tree, 'Client', { url: `${html.url}/greet.proto` }, 'Client');
                    ctx.record('an-address-that-answers-with-an', !!await waitForToast(win, /did not send a \.proto file/, 60), await toastsText(win));
                    ctx.record('and-the-existing-protos-greet-proto', read(ws, 'Client/Protos/greet.proto') === 'syntax = "proto3";\n// mine\n' && read(ws, 'Client/Client.csproj') === clientBefore);
                    await clearToasts(win);

                    await addGrpc(win, tree, 'Web', { url: `${html.url}/slow/other.proto` }, 'Both');
                    const progress = await waitForToast(win, /Download/i, 20);
                    const cancel = progress?.getByRole('button', { name: 'Cancel' });
                    if (cancel && await cancel.count()) await cancel.click();
                    await win.waitForTimeout(3000); // deliberate: after Cancel no error and no file may come; they would within this
                    ctx.record('cancel-on-the-download-notification-stops', !!progress && !(await win.locator('.notification-toast').allInnerTexts()).some(t => /could not|failed|error/i.test(t)) && !existsSync(join(ws.folder, 'Web/Protos/other.proto')), await toastsText(win));
                    await clearToasts(win);

                    // The package source cannot be reached: the item is written, the packages failed; again once reachable: only the packages
                    const nugetConfig = userNuGetConfig(home);
                    await sh(ws, 'dotnet nuget list source');
                    const online = readFileSync(nugetConfig, 'utf8');
                    writeFileSync(nugetConfig, '<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="offline" value="http://127.0.0.1:9/v3/index.json" />\n  </packageSources>\n</configuration>\n');
                    await runCommand(win, 'Developer: Reload Window').catch(() => {});
                    await win.waitForTimeout(3000); // deliberate: lets the reload start; waitForLoadState below would return at once on the old page
                    await win.waitForLoadState('domcontentloaded');
                    await win.locator('.part.editor').waitFor({ timeout: 60000 });
                });
                // After the reload the window is a new one: work in a fresh start with the offline source
                await withWindow(ws, async ({ win, tree, until }) => {
                    await expandPath(win, tree, ['Grpc', 'Client']);
                    await settle(win, tree);
                    await addGrpc(win, tree, 'Client', { file: join(ws.folder, 'shared/greet.proto') }, 'Client');
                    ctx.record('offline-the-item-is-written-and', !!await waitForToast(win, /added, but adding its packages failed/, 240) && /<Protobuf Include="\.\.\\shared\\greet\.proto"/.test(read(ws, 'Client/Client.csproj')) && !/Grpc\.Net\.ClientFactory/.test(read(ws, 'Client/Client.csproj')), await toastsText(win));
                    await clearToasts(win);
                    const nugetConfig = userNuGetConfig(isolateHome(ws));
                    writeFileSync(nugetConfig, '<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" />\n  </packageSources>\n</configuration>\n');
                    await win.waitForTimeout(6000); // deliberate: the old check's pause for the package source to be read again (no state to wait for)
                    await addGrpc(win, tree, 'Client', { file: join(ws.folder, 'shared/greet.proto') }, 'Client');
                    ctx.record('online-again-the-same-reference-adds', !!await waitForToast(win, /its missing packages were added/, 240) && (read(ws, 'Client/Client.csproj').match(/<Protobuf /g) ?? []).length === 1 && /Grpc\.Net\.ClientFactory/.test(read(ws, 'Client/Client.csproj')), await toastsText(win) + read(ws, 'Client/Client.csproj'));
                });
                } finally {
                    html.close();
                    // nuget.org back, also when the part failed while the source was away (the HOME is outside the workspace: no reset puts it back)
                    if (existsSync(userNuGetConfig(isolateHome()))) writeFileSync(userNuGetConfig(isolateHome()), ONLINE);
                }

                // Central Package Management
                const cpm = prepareFixture('grpc', {}, { 'Directory.Packages.props': '<Project>\n  <PropertyGroup>\n    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\n  </PropertyGroup>\n  <ItemGroup>\n  </ItemGroup>\n</Project>\n' });
                await withWindow(cpm, async ({ win, tree }) => {
                    await expandPath(win, tree, ['Grpc', 'Web']);
                    await settle(win, tree);
                    await addGrpc(win, tree, 'Web', { url: GITHUB_PROTO }, 'Both');
                    ctx.record('under-central-package-management-the-reference', !!await waitForToast(win, /gRPC reference greet\.proto added/, 240), await toastsText(win));
                    ctx.record('the-version-goes-to-directory-packages', /<PackageVersion Include="Grpc\.AspNetCore" Version="[\d.]+"/.test(read(cpm, 'Directory.Packages.props')), read(cpm, 'Directory.Packages.props'));
                    ctx.record('and-web-gets-a-packagereference-without', /<PackageReference Include="Grpc\.AspNetCore" \/>/.test(read(cpm, 'Web/Web.csproj')), read(cpm, 'Web/Web.csproj'));
                });
            },
            expect: recorded(['in-a-web-project-both-is', 'the-reference-is-added', 'web-protos-greet-proto-is-downloaded', 'the-item-has-sourceurl', 'only-grpc-aspnetcore-is-added', 'a-download-that-fails-says-so', 'and-the-project-is-unchanged', 'an-address-that-answers-with-an', 'and-the-existing-protos-greet-proto', 'cancel-on-the-download-notification-stops', 'offline-the-item-is-written-and', 'online-again-the-same-reference-adds', 'under-central-package-management-the-reference', 'the-version-goes-to-directory-packages', 'and-web-gets-a-packagereference-without']),
        },
        {
            id: 'S-grpc.4', title: "Update and Remove on Consumer's references: Update only on remote.proto, up to date the second time; the wildcard refused; Remove keeps the file", budget: 420,
            tour: { do: "Right-click each reference; **Update gRPC Reference** on remote.proto twice; **Remove gRPC Reference** on money.proto, then on remote.proto.", expect: "Update only on the reference from a URL; the second update says up to date and keeps the time stamp; money.proto's wildcard Contracts\\*.proto is named and nothing changes; remote.proto's block leaves Consumer.csproj and the file stays.", doc: 'docs/connected-services.md#grpc' },
            run: async ctx => {
                const { prepareFixture, withWindow, addGrpc, sh, isolateHome, read, toastsText, GITHUB_PROTO, repo, expandPath, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, runCommand, userNuGetConfig, settle } = await scope(ctx);
                const ws = prepareFixture('grpc');
                await withWindow(ws, async ({ win, tree, until, below }) => {
                    await expandPath(win, tree, ['Grpc', 'Consumer', 'Connected Services']);
                    await settle(win, tree);
                    const menus = {};
                    for (const name of ['greet.proto (Client)', 'money.proto (None)', 'remote.proto (Client)']) menus[name] = (await menuLabels(win, tree, name)).includes('Update gRPC Reference');
                    ctx.record('update-grpc-reference-is-only-on', JSON.stringify(menus) === JSON.stringify({ 'greet.proto (Client)': false, 'money.proto (None)': false, 'remote.proto (Client)': true }), JSON.stringify(menus));
                    const remote = join(ws.folder, 'Consumer/Protos/remote.proto');
                    const before = readFileSync(remote, 'utf8');
                    await contextMenu(win, tree, 'remote.proto (Client)', ['Update gRPC Reference']);
                    const updated = await waitForToast(win, /remote\.proto updated from|remote\.proto is up to date/, 120);
                    ctx.record('update-downloads-the-file-again-and', !!updated, await toastsText(win));
                    console.log(`note: the fixture's remote.proto ${before === readFileSync(remote, 'utf8') ? 'was the same as GitHub\'s' : 'was replaced'}`);
                    await clearToasts(win);
                    const stamp = statSync(remote).mtimeMs;
                    await contextMenu(win, tree, 'remote.proto (Client)', ['Update gRPC Reference']);
                    ctx.record('a-second-update-says-it-is', !!await waitForToast(win, /remote\.proto is up to date/, 120), await toastsText(win));
                    ctx.record('and-keeps-the-file-s-time', statSync(remote).mtimeMs === stamp);
                    await clearToasts(win);
                    const project = read(ws, 'Consumer/Consumer.csproj');
                    await contextMenu(win, tree, 'money.proto (None)', ['Remove gRPC Reference']);
                    ctx.record('remove-on-money-proto-names-the', !!await waitForToast(win, /Contracts\\\*\.proto/, 30), await toastsText(win));
                    ctx.record('and-changes-nothing', read(ws, 'Consumer/Consumer.csproj') === project);
                    await clearToasts(win);
                    await contextMenu(win, tree, 'remote.proto (Client)', ['Remove gRPC Reference']);
                    const ask = await modal(win);
                    ctx.record('remove-on-remote-proto-asks', !!ask && /remote\.proto/.test(ask.text), ask?.text);
                    if (ask) await ask.press('Remove');
                    const expected = project.replace(/\s*<Protobuf Include="Protos\\remote\.proto" GrpcServices="Client">\s*<SourceUrl>[^<]*<\/SourceUrl>\s*<\/Protobuf>/, '');
                    ctx.record('the-whole-protobuf-block-with-sourceurl', await until(() => read(ws, 'Consumer/Consumer.csproj') === expected, 20), read(ws, 'Consumer/Consumer.csproj'));
                    ctx.record('and-remote-proto-stays-on-disk', existsSync(remote));
                });
            },
            expect: recorded(['update-grpc-reference-is-only-on', 'update-downloads-the-file-again-and', 'a-second-update-says-it-is', 'and-keeps-the-file-s-time', 'remove-on-money-proto-names-the', 'and-changes-nothing', 'remove-on-remote-proto-asks', 'the-whole-protobuf-block-with-sourceurl', 'and-remote-proto-stays-on-disk']),
        },
        {
            id: 'S-grpc.5', title: "An older Google.Protobuf (3.20.0) in Web: Raise, Cancel, and under Central Package Management", budget: 1500,
            tour: { do: "Add shared/greet.proto to Web while it has Google.Protobuf 3.20.0: answer **Raise to ...**, then (on a fresh copy) **Cancel**, then with the version in Directory.Packages.props.", expect: "It asks to raise Google.Protobuf; Raise sets the version, adds Grpc.AspNetCore and the build succeeds; Cancel adds only the item and says to raise it; under CPM it names Client, which uses it too, and raises the PackageVersion.", doc: 'docs/connected-services.md#grpc' },
            run: async ctx => {
                const { prepareFixture, withWindow, addGrpc, sh, isolateHome, read, toastsText, GITHUB_PROTO, repo, expandPath, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, runCommand, userNuGetConfig, settle } = await scope(ctx);
                const old = '<PackageReference Include="Google.Protobuf" Version="3.20.0" />';
                for (const answer of ['Raise', 'Cancel']) {
                    const ws = prepareFixture('grpc', {}, {});
                    writeFileSync(join(ws.folder, 'Web/Web.csproj'), read(ws, 'Web/Web.csproj').replace('</Project>', `  <ItemGroup>\n    ${old}\n  </ItemGroup>\n\n</Project>`));
                    await withWindow(ws, async ({ win, tree }) => {
                        await expandPath(win, tree, ['Grpc', 'Web']);
                        await settle(win, tree);
                        await addGrpc(win, tree, 'Web', { file: join(ws.folder, 'shared/greet.proto') }, 'Both');
                        const ask = await modal(win, 120);
                        ctx.record('it-asks-to-raise-google-protobuf', !!ask && /needs Google\.Protobuf [\d.]+ or newer; Web has 3\.20\.0/.test(ask.text), ask?.text);
                        if (!ask) return;
                        const raise = /Raise to ([\d.]+)/.exec(ask.text)?.[1];
                        await ask.press(answer === 'Raise' ? `Raise to ${raise}` : 'Cancel');
                        if (answer === 'Raise') {
                            ctx.record('raise-the-reference-is-added', !!await waitForToast(win, /gRPC reference greet\.proto added \(Both\)/, 240), await toastsText(win));
                            const xml = read(ws, 'Web/Web.csproj');
                            ctx.record('raise-sets-google-protobuf-and-adds', new RegExp(`Include="Google\\.Protobuf" Version="${raise}"`).test(xml) && /Include="Grpc\.AspNetCore"/.test(xml), xml);
                            const build = await sh(ws, 'dotnet build Web/Web.csproj -nologo');
                            ctx.record('dotnet-build-succeeds-no-nu1605', /Build succeeded/.test(build) && !/NU1605/.test(build), build.slice(-500));
                        } else {
                            ctx.record('cancel-adds-only-the-protobuf-item', !!await waitForToast(win, /not its packages|Raise Google\.Protobuf/, 60) && /<Protobuf /.test(read(ws, 'Web/Web.csproj')) && !/Grpc\.AspNetCore/.test(read(ws, 'Web/Web.csproj')), await toastsText(win));
                        }
                    });
                }
                // Central Package Management: the PackageVersion is raised; another project that uses it is asked about first
                const cpm = prepareFixture('grpc', {}, { 'Directory.Packages.props': '<Project>\n  <PropertyGroup>\n    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageVersion Include="Google.Protobuf" Version="3.20.0" />\n  </ItemGroup>\n</Project>\n' });
                for (const p of ['Web/Web.csproj', 'Client/Client.csproj']) writeFileSync(join(cpm.folder, p), read(cpm, p).replace('</Project>', '  <ItemGroup>\n    <PackageReference Include="Google.Protobuf" />\n  </ItemGroup>\n\n</Project>'));
                await withWindow(cpm, async ({ win, tree }) => {
                    await expandPath(win, tree, ['Grpc', 'Web']);
                    await settle(win, tree);
                    await addGrpc(win, tree, 'Web', { file: join(cpm.folder, 'shared/greet.proto') }, 'Both');
                    const texts = [];
                    for (let i = 0; i < 3; i++) {
                        const ask = await modal(win, i === 0 ? 120 : 10);
                        if (!ask) break;
                        texts.push(ask.text);
                        const buttons = (await win.locator('.monaco-dialog-box .monaco-button').allInnerTexts()).map(b => b.trim());
                        console.log(`question ${i + 1}: ${ask.text} | buttons: ${buttons.join(' / ')}`);
                        const button = buttons.find(b => /^Raise to /.test(b)) ?? buttons.find(b => b === 'Update All Projects') ?? buttons.find(b => !/Cancel/.test(b));
                        await ask.press(button);
                    }
                    ctx.record('under-central-package-management-it-asks', texts.some(t => /Client/.test(t)), JSON.stringify(texts));
                    ctx.record('and-raises-the-packageversion', !!await waitForToast(win, /gRPC reference greet\.proto added/, 240) && !/Google\.Protobuf" Version="3\.20\.0"/.test(read(cpm, 'Directory.Packages.props')), read(cpm, 'Directory.Packages.props'));
                });
            },
            expect: recorded(['it-asks-to-raise-google-protobuf', 'raise-the-reference-is-added', 'raise-sets-google-protobuf-and-adds', 'dotnet-build-succeeds-no-nu1605', 'cancel-adds-only-the-protobuf-item', 'under-central-package-management-it-asks', 'and-raises-the-packageversion']),
        },
    ],
};
