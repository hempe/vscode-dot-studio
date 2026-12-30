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
    'src/services/debug/aspire/aspireHints.ts: irm https://aspire.dev/install.ps1 | iex', // shell commands, put into the CLI warning
    'src/services/debug/aspire/aspireHints.ts: curl -sSL https://aspire.dev/install.sh | bash',
    'src/services/grpc/grpcReferenceService.ts: Google.Protobuf', // a package id
    'src/services/entityFramework/efCommands.ts: dotnet-ef', // a tool's package id, put into "Updating {0}..."
    'src/services/grpc/grpcReferenceService.ts: Client', // the GrpcServices values written to the project file
    'src/services/grpc/grpcReferenceService.ts: Server',
    // A log line (log.warn), not shown: the file has a warn() of its own that shows a message, the test matches the name
    'src/webview/providers/ReverseEngineerPanel.ts: Unknown message type:',
    'src/services/grpc/grpcReferenceService.ts: Both',
    'src/services/grpc/grpcReferenceService.ts: Protocol Buffers', // a product name (file dialog filter)
    'src/services/serviceReferences/serviceReferenceService.ts: gRPC', // a product name
    'src/services/serviceReferences/serviceReferenceService.ts: OpenAPI', // a product name
    'src/services/nuget/feedAuth.ts: 401 Unauthorized', // HTTP status lines
    'src/services/nuget/feedAuth.ts: 403 Forbidden',
    'src/services/shared/ratingPromptVsCode.ts: Visual Studio Marketplace', // store names (product names)
    'src/services/shared/ratingPromptVsCode.ts: Open VSX',
    'src/services/templates/templateService.ts: `${name}.cs`', // a file name (the C# extension), put into "{0} already exists."
    'src/webview/providers/ResxEditorProvider.ts: `${base}.${name}.resx`', // a file name (a new culture file), put into "{0} already exists."
    'src/services/debug/hotReload/hotReloadCommand.ts: `${path.basename(projectPath, path.extname(projectPath))} (watch)`', // terminal name: the project and the `dotnet watch` command
    // Thrown errors that only a bug shows: what the tree or a check before asks for is missing (a node of the tree not in the
    // solution file, an id the extension made). English, for the bug report; the messages around them are translated (issue #49)
    'src/services/code/codeCleanup/cleanupSteps.ts: `Code Cleanup of a ${target.kind} needs the project that owns it`', // its callers always pass the project
    'src/services/nuget/convertToCentral.ts: `${entry.file.path}: ManagePackageVersionsCentrally false cannot be written (${written.outcome})`', // analyzeConversion refuses these files before
    'src/services/solution/nodeIdService.ts: `Failed to parse nodeId: ${error}`', // the tree's own ids
    'src/services/project/items/projectItemEdits.ts: `${target} is not inside the project folder ${projectDir}`', // a guard: its callers pass items of the project
    'src/core/solutionFolderEditor.ts: The solution is not loaded',
    'src/core/solutionFolderEditor.ts: `Solution folder "${guid}" not found`',
    'src/core/solutionFolderEditor.ts: `Solution folder "${folderGuid}" not found`',
    'src/core/solutionFolderEditor.ts: `Solution folder "${targetFolderGuid}" not found`',
    'src/core/solutionFolderEditor.ts: `Solution folder "${node.folderGuid}" not found`',
    'src/core/solutionFolderEditor.ts: `Parent solution folder "${parentNode.name}" not found`',
    'src/parsers/solutionFileEditor.ts: `Could not find the block of solution folder "${folderGuid}"`',
    'src/parsers/solutionFileEditor.ts: `Could not find Project block for solution folder "${folderGuid}"`',
    'src/parsers/solutionFileEditor.ts: `Solution item "${itemPath}" not found in its solution folder`',
    'src/parsers/solutionXFileEditor.ts: `Project "${projectPath}" not found in solution`',
    'src/parsers/solutionXFileEditor.ts: `Solution item "${filePath}" not found in solution`',
    'src/parsers/solutionXFileEditor.ts: `Solution item "${filePath}" not found in solution folder "${fromSegments[fromSegments.length - 1]}"`',
    'src/parsers/solutionXFileEditor.ts: `Solution folder "${segments[segments.length - 1]}" not found`',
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

type Analyzer = {
    visit(): void;
    returnedTexts(fn: ts.FunctionLikeDeclaration, seen: Set<string>): void;
    functions: Map<string, ts.FunctionLikeDeclaration>;
    /** Reports the literals of an expression that is shown */
    text(node: ts.Expression | undefined): void;
};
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
    const result: Analyzer = { visit: () => visit(source), returnedTexts, functions, text: node => text(node) };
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

/**
 * Thrown messages that are shown (issue #49): a `catch (error)` whose message reaches the user (a message, picker or dialog,
 * a t() argument, an `error` property such as a panel's error list, the Testing view's output or test message) shows what the
 * functions called in its `try` throw. Those functions are followed with the type checker, also into what they call, and the
 * literals of their `throw new Error(...)` are reported where they are written. A call inside a `try` whose `catch` throws
 * nothing does not pass its errors on and is not followed.
 */
const ERROR_SINKS = new Set([...SHOWN.keys(), 't', 'appendOutput', 'errored', 'failed', 'TestMessage']);
/** How many calls deep a thrown message is followed from the `try` that shows it */
const THROW_DEPTH = 4;

function checkThrownMessages(files: string[]): void {
    const program = ts.createProgram(files.map(file => path.join(root, file)), {
        target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Bundler,
        strict: true, esModuleInterop: true, skipLibCheck: true, noEmit: true, types: ['node'],
    });
    const checker = program.getTypeChecker();
    const relative = (fileName: string) => path.relative(root, fileName).split(path.sep).join('/');
    const ours = (fileName: string) => {
        const file = relative(fileName);
        return file.startsWith('src/') && !file.startsWith('src/test/') && /\.ts$/.test(file) && !/\.(test|spec)\.ts$|\.d\.ts$/.test(file);
    };
    const followedThrows = new Set<ts.Node>();

    const mentions = (node: ts.Node, names: Set<string>): boolean =>
        (ts.isIdentifier(node) && names.has(node.text)) || (!!ts.forEachChild(node, child => mentions(child, names) || undefined));

    /** Whether the catch block shows the caught error's message */
    const shows = (clause: ts.CatchClause): boolean => {
        const variable = clause.variableDeclaration?.name;
        if (!variable || !ts.isIdentifier(variable)) { return false; }
        const tainted = new Set([variable.text]);
        let shown = false;
        const visit = (node: ts.Node): void => {
            if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && mentions(node.initializer, tainted)) {
                tainted.add(node.name.text);
            }
            if (isCall(node) && ERROR_SINKS.has(calleeName(node) ?? '') && node.arguments?.some(arg => mentions(arg, tainted))) {
                shown = true;
            } else if (ts.isPropertyAssignment(node) && nameOf(node.name) === 'error' && mentions(node.initializer, tainted)) {
                shown = true;
            } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
                && ts.isPropertyAccessExpression(node.left) && node.left.name.text === 'error' && mentions(node.right, tainted)) {
                shown = true;
            }
            ts.forEachChild(node, visit);
        };
        visit(clause.block);
        return shown;
    };

    const declarationOf = (call: Call): ts.FunctionLikeDeclaration | undefined => {
        let declaration: ts.Declaration | undefined = checker.getResolvedSignature(call)?.declaration;
        if (!declaration) {
            let symbol = checker.getSymbolAtLocation(call.expression);
            if (symbol && symbol.flags & ts.SymbolFlags.Alias) { symbol = checker.getAliasedSymbol(symbol); }
            declaration = symbol?.valueDeclaration;
        }
        if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer
            && (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))) {
            declaration = declaration.initializer;
        }
        return declaration && ts.isFunctionLike(declaration) && 'body' in declaration && declaration.body && ours(declaration.getSourceFile().fileName)
            ? declaration as ts.FunctionLikeDeclaration : undefined;
    };

    /** The calls of a block whose errors leave it: not those in a `try` whose `catch` throws nothing, not in nested functions */
    const escapingCalls = (node: ts.Node, calls: Call[] = [], throws?: ts.ThrowStatement[]): void => {
        if (ts.isTryStatement(node)) {
            const rethrows = !node.catchClause || mentionsThrow(node.catchClause.block);
            if (rethrows) { escapingCalls(node.tryBlock, calls, throws); }
            if (node.catchClause) { escapingCalls(node.catchClause.block, calls, throws); }
            if (node.finallyBlock) { escapingCalls(node.finallyBlock, calls, throws); }
            return;
        }
        if (isCall(node)) { calls.push(node); }
        if (throws && ts.isThrowStatement(node)) { throws.push(node); }
        // A callback (`list.map(item => ...)`) throws through the call it is passed to; a function declared here does not
        const callback = ts.isFunctionLike(node) && isCall(node.parent) && !!node.parent.arguments?.includes(node as ts.Expression);
        if (!ts.isFunctionLike(node) || callback || !throws) { ts.forEachChild(node, child => escapingCalls(child, calls, throws)); }
    };
    const mentionsThrow = (node: ts.Node): boolean => ts.isThrowStatement(node) || (!ts.isFunctionLike(node) && !!ts.forEachChild(node, child => mentionsThrow(child) || undefined));

    /** Reports the literal messages a function throws, and those of what it calls */
    const followThrows = (fn: ts.FunctionLikeDeclaration, depth: number): void => {
        if (depth > THROW_DEPTH || followedThrows.has(fn) || !fn.body) { return; }
        followedThrows.add(fn);
        const calls: Call[] = [];
        const throws: ts.ThrowStatement[] = [];
        escapingCalls(fn.body, calls, throws);
        const file = analyzer(relative(fn.getSourceFile().fileName));
        for (const statement of throws) {
            const thrown = statement.expression;
            if (thrown && ts.isNewExpression(thrown) && /Error$/.test(calleeName(thrown) ?? '')) {
                file.text(thrown.arguments?.[0]);
            }
        }
        calls.forEach(call => { const declaration = declarationOf(call); if (declaration) { followThrows(declaration, depth + 1); } });
    };

    for (const file of files) {
        const source = program.getSourceFile(path.join(root, file));
        const visit = (node: ts.Node): void => {
            if (ts.isTryStatement(node) && node.catchClause && shows(node.catchClause)) {
                const calls: Call[] = [];
                escapingCalls(node.tryBlock, calls);
                calls.forEach(call => { const declaration = declarationOf(call); if (declaration) { followThrows(declaration, 1); } });
            }
            ts.forEachChild(node, visit);
        };
        if (source) { visit(source); }
    }
}

describe('user-visible texts of the extension host go through t()', () => {
    test('no literal reaches a message, picker, input box, progress, dialog or terminal name', () => {
        const files = [...sourceFiles('src'), ...sourceFiles('src/webview/providers')];
        expect(files.length).toBeGreaterThan(50);
        found.length = 0;
        files.forEach(check);
        expect([...new Set(found)]).toEqual([]);
    });

    test('no literal reaches the user as the message of a thrown error', () => {
        const files = [...sourceFiles('src'), ...sourceFiles('src/webview/providers')];
        found.length = 0;
        checkThrownMessages(files);
        expect([...new Set(found)]).toEqual([]);
    });
});
