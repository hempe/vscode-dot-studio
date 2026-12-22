// The import graph of the product code in src/ (no tests, no fixtures), read with the TypeScript parser. Used by
// dependencyRules.test.ts.
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

export const srcRoot = path.join(__dirname, '../../..');

export interface ImportEdge {
    /** The importing file, relative to src/ with forward slashes */
    from: string;
    /** A file of ours relative to src/ (`core/Solution.ts`), or the package name (`vscode`, `fs`, `react`) */
    to: string;
    /** `to` is a file of ours */
    local: boolean;
    /** Only types are imported (`import type`, or every name marked `type`): gone at run time */
    typeOnly: boolean;
    /** `import()`: a chunk loaded when first used */
    dynamic: boolean;
}

/** The product files: .ts/.tsx under src/ except tests, test support, fixtures and declarations */
export function productFiles(dir = srcRoot): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return ['node_modules', '__fixtures__', '__tests__', '__mocks__'].includes(entry.name) || full === path.join(srcRoot, 'test') ? [] : productFiles(full);
        }
        return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$|\.d\.ts$/.test(entry.name) ? [rel(full)] : [];
    }).sort();
}

function rel(full: string): string {
    return path.relative(srcRoot, full).split(path.sep).join('/');
}

function resolveLocal(fromFile: string, specifier: string): string | undefined {
    const base = path.join(srcRoot, path.dirname(fromFile), specifier);
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx')]) {
        if (/\.tsx?$/.test(candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return rel(candidate);
    }
    return undefined;
}

function packageName(specifier: string): string {
    const parts = specifier.replace(/^node:/, '').split('/');
    return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/** The imports of one product file */
export function importsOf(file: string): ImportEdge[] {
    const text = fs.readFileSync(path.join(srcRoot, file), 'utf8');
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const edges: ImportEdge[] = [];
    const add = (specifier: string, typeOnly: boolean, dynamic: boolean) => {
        if (specifier.startsWith('.')) {
            const to = resolveLocal(file, specifier);
            // Non-code files (.css, .json) are not part of the rules
            if (to) edges.push({ from: file, to, local: true, typeOnly, dynamic });
        } else {
            edges.push({ from: file, to: packageName(specifier), local: false, typeOnly, dynamic });
        }
    };
    const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            const clause = node.importClause;
            const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : undefined;
            const typeOnly = !!clause && (clause.isTypeOnly || (!clause.name && !!named && named.length > 0 && named.every(element => element.isTypeOnly)));
            add(node.moduleSpecifier.text, typeOnly, false);
        } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
            const named = node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements : undefined;
            add(node.moduleSpecifier.text, node.isTypeOnly || (!!named && named.length > 0 && named.every(element => element.isTypeOnly)), false);
        } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
            add(node.moduleReference.expression.text, node.isTypeOnly, false);
        } else if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
            if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
                add(node.arguments[0].text, false, true);
            } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
                add(node.arguments[0].text, false, false);
            }
        } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
            // `import('x').Type` in a type position
            add(node.argument.literal.text, true, false);
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return edges;
}

/** Every import of every product file */
export function importGraph(): ImportEdge[] {
    return productFiles().flatMap(importsOf);
}
