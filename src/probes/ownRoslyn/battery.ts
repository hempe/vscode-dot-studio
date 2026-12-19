/*
 * PROBE (branch probe/own-roslyn-ls): the language features of the C# language server through VS Code's own provider commands, the
 * same way the editor asks for them. Runs against whatever serves C# (our own client or a C# extension), so the two can be compared.
 * Only with SHINOBI_PROBE_BATTERY=<result file>; writes JSON with what each feature answered and how long it took.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { logger } from '../../core/logger';

const log = logger('OwnRoslynBattery');

type Result = Record<string, unknown>;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function open(folder: string, file: string): Promise<vscode.TextDocument> {
    const document = await vscode.workspace.openTextDocument(path.join(folder, file));
    await vscode.window.showTextDocument(document, { preview: false });
    return document;
}

function at(document: vscode.TextDocument, text: string, offsetInText = 0): vscode.Position {
    const index = document.getText().indexOf(text);
    if (index < 0) {
        throw new Error(`"${text}" not in ${document.fileName}`);
    }
    return document.positionAt(index + offsetInText);
}

/** Polls until `get` returns something truthy, or the time is up; returns the value and how long it took */
async function poll<T>(get: () => Thenable<T> | T, ok: (value: T) => boolean, timeoutMs: number, everyMs = 500): Promise<{ value: T; ms: number }> {
    const start = Date.now();
    let value = await get();
    while (!ok(value) && Date.now() - start < timeoutMs) {
        await sleep(everyMs);
        value = await get();
    }
    return { value, ms: Date.now() - start };
}

const codes = (uri: vscode.Uri) => vscode.languages.getDiagnostics(uri).map(d => `${typeof d.code === 'object' ? d.code.value : d.code}@${d.range.start.line + 1}`);

async function step(results: Result, name: string, run: () => Promise<unknown>): Promise<void> {
    const start = Date.now();
    try {
        const value = await run();
        results[name] = { ms: Date.now() - start, value };
    } catch (error) {
        results[name] = { ms: Date.now() - start, error: error instanceof Error ? error.message : String(error) };
    }
    log.info(`[battery] ${name}: ${JSON.stringify(results[name]).slice(0, 400)}`);
}

/** Semantic token types per line of a document (decoded from the 5-int groups), for the lines that contain `marker` */
async function tokenTypesOnLine(document: vscode.TextDocument, marker: string): Promise<string[] | undefined> {
    const legend = await vscode.commands.executeCommand<vscode.SemanticTokensLegend>('vscode.provideDocumentSemanticTokensLegend', document.uri);
    const tokens = await vscode.commands.executeCommand<vscode.SemanticTokens>('vscode.provideDocumentSemanticTokens', document.uri);
    if (!legend || !tokens) {
        return undefined;
    }
    const line = at(document, marker).line;
    const out: string[] = [];
    let current = 0;
    for (let i = 0; i < tokens.data.length; i += 5) {
        current += tokens.data[i];
        if (current === line) {
            out.push(legend.tokenTypes[tokens.data[i + 3]]);
        }
    }
    return out;
}

export async function runBattery(outFile: string, setContext?: (uri: vscode.Uri, label: RegExp) => Promise<string | undefined>): Promise<Result> {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
    const results: Result = { started: new Date().toISOString(), backend: vscode.extensions.all.filter(e => /csharp|dotrush/i.test(e.id)).map(e => e.id) };
    const save = () => fs.writeFileSync(outFile, JSON.stringify(results, null, 1));

    const order = await open(folder, 'src/Shop.Core/Orders/Order.cs');
    await step(results, 'diagnostics Order.cs (CS0168 expected)', async () => {
        const r = await poll(() => codes(order.uri), c => c.some(x => x.startsWith('CS0168')), 240000);
        return r;
    });
    save();
    await step(results, 'completion after "_lines."', async () => {
        const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', order.uri, at(order, '_lines.Add', 7), '.');
        return { count: list?.items.length, hasAdd: list?.items.some(i => (typeof i.label === 'string' ? i.label : i.label.label) === 'Add'), first: list?.items.slice(0, 5).map(i => typeof i.label === 'string' ? i.label : i.label.label) };
    });
    await step(results, 'hover on OrderLine', async () => {
        const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', order.uri, at(order, 'new OrderLine', 5));
        return hovers?.flatMap(h => h.contents.map(c => (typeof c === 'string' ? c : (c as vscode.MarkdownString).value).slice(0, 200)));
    });
    await step(results, 'definition of OrderLine', async () => {
        const locations = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', order.uri, at(order, 'new OrderLine', 5));
        return locations?.map(l => 'uri' in l ? `${path.basename(l.uri.fsPath)}:${l.range.start.line + 1}` : `${path.basename(l.targetUri.fsPath)}:${l.targetRange.start.line + 1}`);
    });
    await step(results, 'references of Order.Add', async () => {
        const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', order.uri, at(order, 'void Add', 5));
        return locations?.map(l => `${path.relative(folder, l.uri.fsPath)}:${l.range.start.line + 1}`);
    });
    await step(results, 'rename _lines -> _items', async () => {
        const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', order.uri, at(order, '_lines =', 1), '_items');
        return edit?.entries().map(([uri, edits]) => `${path.basename(uri.fsPath)}: ${edits.length} edits`);
    });
    await step(results, 'document symbols', async () => {
        const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', order.uri);
        return symbols?.map(s => s.name);
    });
    await step(results, 'semantic tokens (count)', async () => {
        const tokens = await vscode.commands.executeCommand<vscode.SemanticTokens>('vscode.provideDocumentSemanticTokens', order.uri);
        return tokens ? tokens.data.length / 5 : undefined;
    });
    await step(results, 'folding ranges', async () => (await vscode.commands.executeCommand<vscode.FoldingRange[]>('vscode.executeFoldingRangeProvider', order.uri))?.length);
    await step(results, 'signature help in ThrowIfNegativeOrZero(', async () => {
        const help = await vscode.commands.executeCommand<vscode.SignatureHelp>('vscode.executeSignatureHelpProvider', order.uri, at(order, 'ThrowIfNegativeOrZero(', 22), '(');
        return help?.signatures.map(s => s.label);
    });
    save();

    const calculator = await open(folder, 'src/Shop.Core/Pricing/PriceCalculator.cs');
    await step(results, 'diagnostics PriceCalculator.cs (CS8602 expected)', async () => poll(() => codes(calculator.uri), c => c.some(x => x.startsWith('CS8602')), 60000));
    await step(results, 'inlay hints PriceCalculator.cs', async () => {
        const hints = await vscode.commands.executeCommand<vscode.InlayHint[]>('vscode.executeInlayHintProvider', calculator.uri, new vscode.Range(0, 0, calculator.lineCount, 0));
        return hints?.map(h => typeof h.label === 'string' ? h.label : h.label.map(p => p.value).join(''));
    });

    // Formatting: a copy of the class with its indentation removed
    const messy = await open(folder, 'src/Shop.Core/Orders/Messy.cs');
    await step(results, 'format document Messy.cs', async () => {
        const edits = await poll(() => vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider', messy.uri, { tabSize: 4, insertSpaces: true }), e => !!e?.length, 30000, 1000);
        return { edits: edits.value?.length, ms: edits.ms };
    });
    await step(results, 'format on type ("}")', async () => {
        const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatOnTypeProvider', messy.uri, at(messy, '}', 1), '}', { tabSize: 4, insertSpaces: true });
        return edits?.length;
    });

    // Code actions: the server's own and our refactorings (our providers ask the server through csharpServer.ts)
    const product = await open(folder, 'src/Shop.Core/Catalog/Product.cs');
    await step(results, 'code actions on class Product (ours: Extract superclass...)', async () => {
        const position = at(product, 'class Product', 6);
        const r = await poll(async () => (await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', product.uri, new vscode.Range(position, position), undefined, 50)) ?? [],
            actions => actions.some(a => /superclass/i.test(a.title)), 60000, 2000);
        return { ms: r.ms, titles: r.value.map(a => a.title) };
    });
    await step(results, 'code actions on unused variable (server fixes)', async () => {
        const position = at(order, 'unused;', 1);
        const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', order.uri, new vscode.Range(position, position), undefined, 50);
        return actions?.map(a => `${a.title}${a.command ? ` [${a.command.command}]` : ''}${a.edit ? ' [edit]' : ''}`);
    });
    save();

    // Source generators: our own (Shop.Generators, a project reference) and Mapperly (NuGet)
    const use = await open(folder, 'src/Shop.Core/Catalog/ProductUse.cs');
    await step(results, 'generators: diagnostics ProductUse.cs (none expected)', async () => {
        await sleep(5000);
        return codes(use.uri);
    });
    await step(results, 'generators: definition of Describe()', async () => {
        const locations = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', use.uri, at(use, 'Describe()', 1));
        const uris = locations?.map(l => 'uri' in l ? l.uri : l.targetUri) ?? [];
        const text = uris[0] ? (await vscode.workspace.openTextDocument(uris[0])).getText().slice(0, 200) : undefined;
        return { uris: uris.map(u => u.toString()), text };
    });

    // Multi-targeting: which branch of #if is live, then the other context
    const platform = await open(folder, 'src/Shop.Multi/Platform.cs');
    await step(results, 'multi-target: tokens default context', async () => {
        await poll(() => codes(platform.uri), () => true, 1);
        await sleep(3000);
        return { ten: await tokenTypesOnLine(platform, 'return "ten"'), eight: await tokenTypesOnLine(platform, 'return "eight"') };
    });
    if (setContext) {
        await step(results, 'multi-target: switch to net10.0', async () => setContext(platform.uri, /net10\.0/));
        await step(results, 'multi-target: tokens after the switch', async () => {
            await sleep(3000);
            return { ten: await tokenTypesOnLine(platform, 'return "ten"'), eight: await tokenTypesOnLine(platform, 'return "eight"') };
        });
        await step(results, 'multi-target: hover on Name() after the switch', async () => {
            const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', platform.uri, at(platform, 'Name()', 1));
            return hovers?.flatMap(h => h.contents.map(c => (typeof c === 'string' ? c : (c as vscode.MarkdownString).value).slice(0, 300)));
        });
    }
    save();

    // Razor: a component (.razor) and a page (.cshtml)
    const counter = await open(folder, 'src/Shop.Web/Components/Counter.razor');
    results['razor languageId'] = counter.languageId;
    await step(results, 'razor: diagnostics Counter.razor (CS0103 expected)', async () => poll(() => codes(counter.uri), c => c.some(x => x.startsWith('CS0103')), 60000));
    await step(results, 'razor: hover on currentCount', async () => {
        const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', counter.uri, at(counter, 'currentCount++', 3));
        return hovers?.flatMap(h => h.contents.map(c => (typeof c === 'string' ? c : (c as vscode.MarkdownString).value).slice(0, 200)));
    });
    await step(results, 'razor: completion in @code after "currentCount"', async () => {
        const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', counter.uri, at(counter, 'currentCount++', 7));
        return { count: list?.items.length, first: list?.items.slice(0, 5).map(i => typeof i.label === 'string' ? i.label : i.label.label) };
    });
    await step(results, 'razor: completion in markup "<butt"', async () => {
        const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', counter.uri, at(counter, '<button', 3));
        return { count: list?.items.length, first: list?.items.slice(0, 8).map(i => typeof i.label === 'string' ? i.label : i.label.label) };
    });
    await step(results, 'razor: definition of IncrementCount from @onclick', async () => {
        const locations = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', counter.uri, at(counter, '"IncrementCount"', 3));
        return locations?.map(l => 'uri' in l ? `${path.basename(l.uri.fsPath)}:${l.range.start.line + 1}` : `${path.basename(l.targetUri.fsPath)}:${l.targetRange.start.line + 1}`);
    });
    await step(results, 'razor: semantic tokens (count)', async () => {
        const tokens = await vscode.commands.executeCommand<vscode.SemanticTokens>('vscode.provideDocumentSemanticTokens', counter.uri);
        return tokens ? tokens.data.length / 5 : undefined;
    });
    const page = await open(folder, 'src/Shop.Web/Pages/Index.cshtml');
    results['cshtml languageId'] = page.languageId;
    await step(results, 'razor: hover on IndexModel in Index.cshtml', async () => {
        await sleep(3000);
        const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', page.uri, at(page, 'IndexModel', 3));
        return hovers?.flatMap(h => h.contents.map(c => (typeof c === 'string' ? c : (c as vscode.MarkdownString).value).slice(0, 200)));
    });

    // Project file edit: does the server reload (and how often)? A package added on disk, as the NuGet manager does
    results.finished = new Date().toISOString();
    save();
    return results;
}
