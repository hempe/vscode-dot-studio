import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

/**
 * i18nCoverage checks that every t() key is in the bundles; this test finds the texts that never reach t(): string and
 * template literals handed to VS Code's dialogs, pickers and notifications in the extension host. A text is flagged when
 * it is a literal, a `cond ? 'a' : 'b'`, a concatenation with a literal, or a const of the same file initialized with one.
 * Functions of the same file that pass a parameter on to such a call (`ask: (message, ...buttons) => showInformationMessage(...)`)
 * are checked at their call sites too. What a function returns is followed into the module it is imported from
 * (`const problem = itemNameProblem(name)` shown in a message: the literals `itemNameProblem` returns are flagged, issue #48).
 */

const root = path.join(__dirname, '../../../..');

/**
 * Real exceptions, as `file: text`. Keep each one commented.
 */
const ALLOWED = new Set<string>([
    // Code words and names, the same in every language
    'src/services/debug/monoDebug.ts: ms-vscode.mono-debug', // an extension id
    'src/services/grpc/grpcReferenceService.ts: Google.Protobuf', // a package id
    'src/services/grpc/grpcReferenceService.ts: Client', // the GrpcServices values written to the project file
    'src/services/grpc/grpcReferenceService.ts: Server',
    'src/services/grpc/grpcReferenceService.ts: Both',
    'src/services/grpc/grpcReferenceService.ts: Protocol Buffers', // a product name (file dialog filter)
    'src/services/serviceReferences/serviceReferenceService.ts: gRPC', // a product name
    'src/services/nuget/feedAuth.ts: 401 Unauthorized', // HTTP status lines
    'src/services/nuget/feedAuth.ts: 403 Forbidden',
    'src/services/shared/ratingPromptVsCode.ts: Visual Studio Marketplace', // store names (product names)
    'src/services/shared/ratingPromptVsCode.ts: Open VSX',
    'src/services/templates/templateService.ts: `${name}.cs`', // a file name (the C# extension), put into "{0} already exists."
    'src/services/debug/hotReload/hotReloadCommand.ts: `${path.basename(projectPath, path.extname(projectPath))} (watch)`', // terminal name: the project and the `dotnet watch` command
]);

/** Files whose functions return `{ error }` objects that a wizard shows as they are (the New Item / Project / Solution wizards) */
const RETURNED_ERRORS = new Set([
    'src/services/templates/templateService.ts',
    'src/services/solution/actions/newSolutionItem.ts',
]);

/** Texts that carry no words: empty, punctuation, or only codicons like `$(gear)` and URLs */
const wordless = (text: string) => !/[A-Za-z]/.test(text.replace(/\$\([\w~-]+\)/g, '').replace(/https?:\/\/\S+/g, ''));

type Kind = 'text' | 'items' | 'options';

/** Which arguments of which calls are shown to the user, by the name of the called method */
const SHOWN = new Map<string, (index: number) => Kind | undefined>(Object.entries({
    showInformationMessage: (_index: number) => 'text',
    showWarningMessage: (_index: number) => 'text',
    showErrorMessage: (_index: number) => 'text',
    showQuickPick: (index: number) => index === 0 ? 'items' : 'options',
    showInputBox: (_index: number) => 'options',
    withProgress: (index: number) => index === 0 ? 'options' : undefined,
    showOpenDialog: (_index: number) => 'options',
    showSaveDialog: (_index: number) => 'options',
    createTerminal: (index: number) => index === 0 ? 'text' : undefined,
    createWebviewPanel: (index: number) => index === 1 ? 'text' : undefined,
    setStatusBarMessage: (index: number) => index === 0 ? 'text' : undefined,
    // `progress.report({ message })` of withProgress
    report: (index: number) => index === 0 ? 'options' : undefined,
    // `new vscode.Task(definition, scope, name, ...)`: the name is the terminal's title and the task picker's entry
    Task: (index: number) => index === 2 ? 'text' : undefined,
}));

/** Properties of an options object (or message item) that are shown */
const SHOWN_OPTIONS = new Set(['title', 'detail', 'placeHolder', 'prompt', 'openLabel', 'saveLabel', 'name', 'message']);
/** Properties of a quick pick item that are shown */
const SHOWN_ITEM = new Set(['label', 'description', 'detail']);

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
        const relative = path.join(dir, entry.name).split(path.sep).join('/');
        if (entry.isDirectory()) {
            // The React webviews have their own t(); their providers run in the extension host and are added below
            const skip = ['__fixtures__', 'test', '__mocks__'].includes(entry.name) || relative === 'src/webview';
            return skip ? [] : sourceFiles(relative);
        }
        return /\.ts$/.test(entry.name) && !/\.(test|spec)\.ts$|\.d\.ts$/.test(entry.name) ? [relative] : [];
    });
}

const nameOf = (node: ts.Node | undefined): string | undefined =>
    node && (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isPrivateIdentifier(node)) ? node.text : undefined;

type Call = ts.CallExpression | ts.NewExpression;
const isCall = (node: ts.Node): node is Call => ts.isCallExpression(node) || ts.isNewExpression(node);
const calleeName = (call: Call): string | undefined =>
    ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : nameOf(call.expression);

/** What every checked file found, also in the modules their imported functions come from */
const found: string[] = [];

type Analyzer = { visit(): void; returnedTexts(fn: ts.FunctionLikeDeclaration, seen: Set<string>): void; functions: Map<string, ts.FunctionLikeDeclaration> };
const analyzers = new Map<string, Analyzer>();
/** Imported functions already followed, as `file#name`, so a cycle of imports ends */
const followed = new Set<string>();

/** The source file a relative import points at (`../project/itemNames` → `src/services/project/itemNames.ts`) */
function resolveImport(from: string, specifier: string): string | undefined {
    if (!specifier.startsWith('.')) { return undefined; }
    const base = path.posix.join(path.posix.dirname(from), specifier);
    return [`${base}.ts`, `${base}/index.ts`].find(candidate => fs.existsSync(path.join(root, candidate)));
}

function check(file: string): void {
    analyzer(file).visit();
}

function analyzer(file: string): Analyzer {
    const cached = analyzers.get(file);
    if (cached) { return cached; }
    const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);

    /** Functions imported from other files of the extension, by local name: where from and their exported name */
    const imports = new Map<string, { module: string; name: string }>();
    for (const statement of source.statements) {
        if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && !statement.importClause?.isTypeOnly) {
            const module = resolveImport(file, statement.moduleSpecifier.text);
            const bindings = statement.importClause?.namedBindings;
            if (module && bindings && ts.isNamedImports(bindings)) {
                bindings.elements.forEach(element => imports.set(element.name.text, { module, name: (element.propertyName ?? element.name).text }));
            }
        }
    }

    /** const/let declarations of the file by name, to follow `const TRUST = 'Trust'` */
    const declarations = new Map<string, ts.Expression>();
    /** Functions of the file by name, to follow `message(status)` */
    const functions = new Map<string, ts.FunctionLikeDeclaration>();
    const collect = (node: ts.Node): void => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
            if (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) {
                functions.set(node.name.text, node.initializer);
            } else {
                declarations.set(node.name.text, node.initializer);
            }
        } else if (ts.isFunctionDeclaration(node) && node.name) {
            functions.set(node.name.text, node);
        }
        ts.forEachChild(node, collect);
    };
    collect(source);

    const report = (node: ts.Node, text: string) => {
        if (!wordless(text) && !ALLOWED.has(`${file}: ${text}`)) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart());
            found.push(`${file}:${line + 1}: ${text}`);
        }
    };

    const text = (node: ts.Expression | undefined, seen = new Set<string>()): void => {
        if (!node) { return; }
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
            report(node, node.text);
        } else if (ts.isTemplateExpression(node)) {
            // Only its own words count: `$(folder-opened) ${t('Browse...')}` is fine
            if (!wordless([node.head, ...node.templateSpans.map(span => span.literal)].map(part => part.text).join(''))) {
                report(node, node.getText());
            } else {
                node.templateSpans.forEach(span => text(span.expression, seen));
            }
        } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSpreadElement(node)) {
            text(node.expression, seen);
        } else if (ts.isConditionalExpression(node)) {
            text(node.whenTrue, seen);
            text(node.whenFalse, seen);
        } else if (ts.isBinaryExpression(node) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) {
            text(node.left, seen);
            text(node.right, seen);
        } else if (ts.isArrayLiteralExpression(node)) {
            node.elements.forEach(element => text(element, seen));
        } else if (ts.isObjectLiteralExpression(node)) {
            properties(node, SHOWN_OPTIONS, seen);
        } else if (ts.isIdentifier(node) && !seen.has(node.text)) {
            text(declarations.get(node.text), new Set(seen).add(node.text));
        } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'join') {
            // `[...lines].join('\n')`
            text(node.expression.expression, seen);
        } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't') {
            // The arguments of t() are put into the translated sentence: an English fragment there stays English
            node.arguments.slice(1).forEach(arg => text(arg, seen));
        } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && !seen.has(node.expression.text)) {
            // `message(status)`: what a function of this file returns
            const fn = functions.get(node.expression.text);
            const imported = imports.get(node.expression.text);
            if (fn) {
                returnedTexts(fn, new Set(seen).add(node.expression.text));
            } else if (imported && !followed.has(`${imported.module}#${imported.name}`)) {
                // `itemNameProblem(name)` of another module: the texts it returns are shown here, report them where they are written
                followed.add(`${imported.module}#${imported.name}`);
                const other = analyzer(imported.module);
                const importedFn = other.functions.get(imported.name);
                if (importedFn) { other.returnedTexts(importedFn, new Set([imported.name])); }
            }
        } else if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) {
            returnedTexts(node, seen);
        }
    };

    const returnedTexts = (fn: ts.FunctionLikeDeclaration, seen: Set<string>): void => {
        if (fn.body && !ts.isBlock(fn.body)) {
            text(fn.body, seen);
            return;
        }
        const visitReturns = (node: ts.Node): void => {
            if (ts.isReturnStatement(node)) { text(node.expression, seen); }
            if (!ts.isFunctionLike(node)) { ts.forEachChild(node, visitReturns); }
        };
        if (fn.body) { ts.forEachChild(fn.body, visitReturns); }
    };

    const properties = (node: ts.ObjectLiteralExpression, shown: Set<string>, seen: Set<string>) => {
        for (const property of node.properties) {
            const name = nameOf(property.name);
            if (ts.isPropertyAssignment(property) && name === 'filters' && ts.isObjectLiteralExpression(property.initializer)) {
                // The names of file dialog filters are shown
                property.initializer.properties.forEach(filter => { if (ts.isStringLiteral(filter.name!)) { report(filter, filter.name.text); } });
            } else if (name && shown.has(name)) {
                text(ts.isPropertyAssignment(property) ? property.initializer : ts.isShorthandPropertyAssignment(property) ? property.name : undefined, seen);
            }
        }
    };

    /** Quick pick items: every string and every item's label, description and detail in the expression */
    const items = (node: ts.Node | undefined, seen = new Set<string>()): void => {
        if (!node) { return; }
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
            text(node);
        } else if (ts.isObjectLiteralExpression(node)) {
            properties(node, SHOWN_ITEM, seen);
        } else if (ts.isArrayLiteralExpression(node)) {
            node.elements.forEach(element => items(element, seen));
        } else if (ts.isConditionalExpression(node)) {
            items(node.whenTrue, seen);
            items(node.whenFalse, seen);
        } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSpreadElement(node) || ts.isAwaitExpression(node)) {
            items(node.expression, seen);
        } else if (ts.isIdentifier(node) && !seen.has(node.text)) {
            items(declarations.get(node.text), new Set(seen).add(node.text));
        } else if (ts.isCallExpression(node)) {
            // `[...].map(x => ({ label: ... }))`: what the callback returns; `list.filter(...)`: the list
            if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text !== 'map') { items(node.expression.expression, seen); }
            node.arguments.filter(arg => ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)).forEach(fn => returned(fn, seen));
        }
    };
    const returned = (fn: ts.Node, seen: Set<string>): void => {
        if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) {
            items(fn.body, seen);
            return;
        }
        const visitReturns = (node: ts.Node): void => {
            if (ts.isReturnStatement(node)) { items(node.expression, seen); }
            if (!ts.isFunctionLike(node)) { ts.forEachChild(node, visitReturns); }
        };
        ts.forEachChild(fn, visitReturns);
    };

    const argument = (kind: Kind, node: ts.Expression) => {
        if (kind === 'items') {
            items(node);
        } else if (kind === 'options') {
            if (ts.isObjectLiteralExpression(node)) {
                properties(node, SHOWN_OPTIONS, new Set());
                // Messages of validateInput are shown too
                node.properties.filter(p => nameOf(p.name) === 'validateInput').forEach(p => returns(p));
            } else {
                text(node);
            }
        } else {
            text(node);
        }
    };

    const returns = (node: ts.Node): void => {
        if (ts.isReturnStatement(node)) {
            text(node.expression);
        } else if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) {
            text(node.body);
        }
        ts.forEachChild(node, returns);
    };

    /** Functions of this file that pass their parameters on to a shown argument: name → kind by parameter index */
    const wrappers = new Map<string, (index: number) => Kind | undefined>();
    const findWrappers = (node: ts.Node): void => {
        if (isCall(node)) {
            const shown = SHOWN.get(calleeName(node) ?? '');
            const fn = shown && enclosingFunction(node);
            const name = fn && functionName(fn);
            if (shown && fn && name) {
                const parameters = fn.parameters.map(p => nameOf(p.name));
                const kinds = new Map<number, Kind>();
                const rest = fn.parameters.findIndex(p => p.dotDotDotToken);
                node.arguments?.forEach((arg, index) => {
                    const kind = shown(index);
                    const forwarded = [arg, ...(ts.isObjectLiteralExpression(arg) ? arg.properties.filter(p => SHOWN_OPTIONS.has(nameOf(p.name) ?? '')).map(p =>
                        ts.isShorthandPropertyAssignment(p) ? p.name : ts.isPropertyAssignment(p) ? p.initializer : p) : [])];
                    for (const expression of forwarded) {
                        const inner = ts.isSpreadElement(expression) ? expression.expression : expression;
                        const parameter = ts.isIdentifier(inner) ? parameters.indexOf(inner.text) : -1;
                        if (kind && parameter >= 0) { kinds.set(parameter, expression === arg ? kind : 'text'); }
                    }
                });
                if (kinds.size > 0) {
                    const restKind = rest >= 0 ? kinds.get(rest) : undefined;
                    wrappers.set(name, index => kinds.get(index) ?? (rest >= 0 && index >= rest ? restKind : undefined));
                }
            }
        }
        ts.forEachChild(node, findWrappers);
    };
    findWrappers(source);

    const visit = (node: ts.Node): void => {
        if (RETURNED_ERRORS.has(file) && ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) {
            properties(node.expression, new Set(['error']), new Set());
        }
        if (isCall(node)) {
            const name = calleeName(node) ?? '';
            const shown = SHOWN.get(name) ?? wrappers.get(name);
            if (shown) {
                node.arguments?.forEach((arg, index) => { const kind = shown(index); if (kind) { argument(kind, arg); } });
            }
        }
        ts.forEachChild(node, visit);
    };
    const result: Analyzer = { visit: () => visit(source), returnedTexts, functions };
    analyzers.set(file, result);
    return result;
}

function enclosingFunction(node: ts.Node): ts.SignatureDeclaration & { parameters: ts.NodeArray<ts.ParameterDeclaration> } | undefined {
    for (let current = node.parent; current; current = current.parent) {
        if (ts.isArrowFunction(current) || ts.isFunctionExpression(current) || ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current)) {
            return current;
        }
    }
    return undefined;
}

function functionName(fn: ts.Node): string | undefined {
    if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name) { return nameOf(fn.name); }
    const parent = fn.parent;
    if (ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent)) { return nameOf(parent.name); }
    return undefined;
}

describe('user-visible texts of the extension host go through t()', () => {
    test('no literal reaches a message, picker, input box, progress, dialog or terminal name', () => {
        const files = [...sourceFiles('src'), ...sourceFiles('src/webview/providers')];
        expect(files.length).toBeGreaterThan(50);
        files.forEach(check);
        expect([...new Set(found)]).toEqual([]);
    });
});
