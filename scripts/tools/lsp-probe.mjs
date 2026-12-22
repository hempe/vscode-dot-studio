// Minimal LSP client for the Roslyn language server over stdio, to probe what the C# server offers outside VS Code.
// It starts `Microsoft.CodeAnalysis.LanguageServer --stdio [--extension <dll>]` (ROSLYN_SERVER, default the muhammad-sammy.csharp
// extension's .roslyn folder) on a copy of the Contoso sample (scripts/screenshots/sample, restored with `dotnet restore Contoso.slnx`),
// waits for the projects, and prints the code actions at a few positions of src/Shop.Core/Orders/Order.cs (FILE for another file) and
// what resolving *Extract interface* edits. NEWFILE=1 (or =open) and TOUCH=1 replay what Extract Interface does to the workspace.
//
//     node scripts/tools/lsp-probe.mjs <copy of the sample> [out/server-extension/Shinobi.Refactorings.dll]
//
// Written for the 2026-11-02 spike that loaded a refactoring provider into the C# extension's language server; it works, and the
// refactorings are built on it (server-extension/, see *Refactorings inside the C# server* in docs/history.md). Not part of the
// extension or its build.
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
const extension = process.argv[3]; // dll or ''
const server = process.env.ROSLYN_SERVER ?? process.env.HOME + '/.vscode-oss/extensions/muhammad-sammy.csharp-2.160.9-g01198ecc1f-linux-x64/.roslyn/Microsoft.CodeAnalysis.LanguageServer';
const logDir = fs.mkdtempSync('/tmp/roslyn-spike-logs-');
const args = ['--stdio', '--logLevel', 'Information', '--extensionLogDirectory', logDir, '--autoLoadProjects', ...(extension ? ['--extension', extension] : [])];
const child = spawn(server, args, { stdio: ['pipe', 'pipe', 'pipe'] });
let buffer = Buffer.alloc(0);
let nextId = 1;
const pending = new Map();
const notifications = [];
const serverLog = [];
child.stderr.on('data', d => serverLog.push(d.toString()));
child.stdout.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd < 0) return;
    const length = Number(/Content-Length: (\d+)/i.exec(buffer.slice(0, headerEnd).toString())[1]);
    if (buffer.length < headerEnd + 4 + length) return;
    const message = JSON.parse(buffer.slice(headerEnd + 4, headerEnd + 4 + length).toString());
    buffer = buffer.slice(headerEnd + 4 + length);
    if (message.id !== undefined && message.method) {
      // a request from the server: answer with null/empty
      const result = message.method === 'workspace/configuration' ? (message.params.items ?? []).map(() => null) : null;
      send({ jsonrpc: '2.0', id: message.id, result });
    } else if (message.id !== undefined && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    } else if (message.method) {
      notifications.push(message.method);
      if (message.method === 'window/logMessage' && /extension|Extension|Shinobi/.test(JSON.stringify(message.params))) serverLog.push('LOG ' + JSON.stringify(message.params).slice(0, 300));
    }
  }
});
const send = m => { const body = JSON.stringify(m); child.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`); };
const request = (method, params, timeout = 60000) => new Promise((resolve, reject) => {
  const id = nextId++;
  const timer = setTimeout(() => reject(new Error('timeout ' + method)), timeout);
  pending.set(id, m => { clearTimeout(timer); resolve(m); });
  send({ jsonrpc: '2.0', id, method, params });
});
const notify = (method, params) => send({ jsonrpc: '2.0', method, params });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const rootUri = pathToFileURL(root).href;
const init = await request('initialize', {
  processId: process.pid, rootUri, workspaceFolders: [{ uri: rootUri, name: 'Contoso' }],
  capabilities: { workspace: { configuration: true, workspaceFolders: true }, textDocument: { codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ['', 'quickfix', 'refactor', 'refactor.extract', 'refactor.inline', 'refactor.rewrite', 'source'] } }, dataSupport: true, resolveSupport: { properties: ['edit'] } } } },
});
console.log('initialized, server caps codeAction:', JSON.stringify(init.result?.capabilities?.codeActionProvider));
notify('initialized', {});
notify('solution/open', { solution: pathToFileURL(path.join(root, 'Contoso.slnx')).href });
for (let i = 0; i < 120 && !notifications.includes('workspace/projectInitializationComplete'); i++) await sleep(1000);
console.log('project initialization complete:', notifications.includes('workspace/projectInitializationComplete'));

const file = path.join(root, process.env.FILE ?? 'src/Shop.Core/Orders/Order.cs');
const text = fs.readFileSync(file, 'utf8');
const uri = pathToFileURL(file).href;
notify('textDocument/didOpen', { textDocument: { uri, languageId: 'csharp', version: 1, text } });
await sleep(3000);
if (process.env.NEWFILE) {
  // What Extract Interface does: the class gets a base type from a file that is created next to it. NEWFILE=open also opens the new file (as VS Code does for an edit that creates it)
  const created = path.join(path.dirname(file), 'IOrder.cs');
  const body = 'namespace Shop.Core.Orders;\n\npublic interface IOrder\n{\n    decimal Total { get; }\n}\n';
  fs.writeFileSync(created, body);
  const edited = text.replace('public class Order', 'public class Order : IOrder');
  notify('textDocument/didChange', { textDocument: { uri, version: 2 }, contentChanges: [{ text: edited }] });
  if (process.env.NEWFILE === 'open') notify('textDocument/didOpen', { textDocument: { uri: pathToFileURL(created).href, languageId: 'csharp', version: 1, text: body } });
  notify('workspace/didChangeWatchedFiles', { changes: [{ uri: pathToFileURL(created).href, type: 1 }] });
  if (process.env.TOUCH) {
    const csproj = fs.readdirSync(path.join(root, 'src/Shop.Core')).find(f => f.endsWith('.csproj'));
    const projectPath = path.join(root, 'src/Shop.Core', csproj);
    const now = new Date(); fs.utimesSync(projectPath, now, now);
    notify('workspace/didChangeWatchedFiles', { changes: [{ uri: pathToFileURL(projectPath).href, type: 2 }] });
  }
  await sleep(8000);
  const report = await request('textDocument/diagnostic', { textDocument: { uri } });
  console.log('NEWFILE diagnostics of Order.cs:', JSON.stringify((report.result?.items ?? report.error ?? []).map?.(d => d.code) ?? report));
  fs.rmSync(created);
}
const lines = text.split('\n');
const probes = [
  ['class name', /public class Order\b/, 'Order'],
  ['method name', /public void Add\(/, 'Add'],
  ['method parameter', /public void Add\(/, 'product'],
  ['property name', /public decimal Total/, 'Total'],
  ['field name', /private readonly List<OrderLine> _lines/, '_lines'],
  ['namespace', /^namespace /, 'Shop'],
  ['local variable', /int unused/, 'unused'],
];
const actions = [];
for (const [label, re, token] of probes) {
  const line = lines.findIndex(l => re.test(l));
  if (line < 0) { console.log(label, ': line not found'); continue; }
  const character = lines[line].indexOf(token) + 1;
  const result = await request('textDocument/codeAction', { textDocument: { uri }, range: { start: { line, character }, end: { line, character } }, context: { diagnostics: [] } });
  actions.push(...(result.result ?? []));
  console.log(`== ${label} (${line + 1}:${character + 1}):`, (result.result ?? []).map(a => a.title).join(' || '));
}
console.log('Shinobi action present:', actions.some(a => /Shinobi/.test(a.title)));
if (process.env.PROBE_MESSAGE) {
  // PROBE_MESSAGE='{"method":"textDocument/_vs_dipatchExtensionMessage","params":{...}}', with {{uri}} and {{dll}} replaced
  // a JSON array of such objects is sent one after the other
  const probes = [].concat(JSON.parse(process.env.PROBE_MESSAGE.replaceAll('{{uri}}', uri).replaceAll('{{dll}}', extension)));
  for (const probe of probes) {
    const reply = await request(probe.method, probe.params);
    console.log('PROBE reply:', JSON.stringify(reply).slice(0, 1500)); if (process.env.PROBE_OUT) fs.writeFileSync(process.env.PROBE_OUT, JSON.stringify(reply));
  }
}
console.log('server stderr tail:', serverLog.join('').split('\n').slice(-6).join('\n').slice(0, 600));
child.kill();
process.exit(0);
