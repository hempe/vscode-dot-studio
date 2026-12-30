import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

/**
 * Generate TypeScript Interface (#180): the fixtures of the server extension's tests (server-extension/Shinobi.Refactorings.Tests/TypeScript)
 * hold the TypeScript the generator writes for C# types (expected.ts, checked by the xunit tests) and the JSON System.Text.Json really
 * writes for samples of those types (samples.json, also produced by the xunit tests). Here tsc compiles the TypeScript in strict mode and
 * checks every sample as an object literal of its type: a missing, extra or misnamed property or a wrong type fails.
 */
const FIXTURES = path.join(__dirname, '../../../../../server-extension/Shinobi.Refactorings.Tests/TypeScript');

/** The errors of tsc --noEmit --strict on the files (in memory), as text */
function compile(files: Record<string, string>): string[] {
    const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, isolatedModules: true, types: [] };
    const host = ts.createCompilerHost(options);
    const read = host.readFile.bind(host);
    const exists = host.fileExists.bind(host);
    const sourceFile = host.getSourceFile.bind(host);
    const own = (name: string) => files[path.basename(name)] !== undefined && path.dirname(name) === '/virtual';
    host.readFile = name => own(name) ? files[path.basename(name)] : read(name);
    host.fileExists = name => own(name) || exists(name);
    const directoryExists = host.directoryExists?.bind(host);
    host.directoryExists = name => name === '/virtual' || (directoryExists?.(name) ?? true);
    host.getSourceFile = (name, version, onError) => own(name)
        ? ts.createSourceFile(name, files[path.basename(name)], version)
        : sourceFile(name, version, onError);
    const program = ts.createProgram(Object.keys(files).map(name => `/virtual/${name}`), options, host);
    return ts.getPreEmitDiagnostics(program).map(d => `${d.file?.fileName ?? ''}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
}

const scenarios = fs.readdirSync(FIXTURES).filter(name => fs.existsSync(path.join(FIXTURES, name, 'expected.ts')));

describe('Generate TypeScript Interface: the generated TypeScript compiles and describes what System.Text.Json writes', () => {
    it('has fixtures', () => {
        expect(scenarios).toEqual(expect.arrayContaining(['Web', 'Options']));
    });

    it.each(scenarios)('%s: expected.ts compiles with tsc --strict', scenario => {
        const types = fs.readFileSync(path.join(FIXTURES, scenario, 'expected.ts'), 'utf8');
        expect(compile({ 'types.ts': types })).toEqual([]);
    });

    it.each(scenarios)('%s: every sample is a value of its type', scenario => {
        const types = fs.readFileSync(path.join(FIXTURES, scenario, 'expected.ts'), 'utf8');
        const samples = JSON.parse(fs.readFileSync(path.join(FIXTURES, scenario, 'samples.json'), 'utf8')) as { type: string; json: unknown }[];
        expect(samples.length).toBeGreaterThan(0);
        const exported = [...types.matchAll(/^export (?:interface|type|enum) (\w+)/gm)].map(match => match[1]);
        const check = [
            `import type { ${exported.join(', ')} } from './types';`,
            ...samples.map((sample, index) => `export const sample${index}: ${sample.type} = ${JSON.stringify(sample.json, null, 2)};`),
        ].join('\n');
        expect(compile({ 'types.ts': types, 'samples.ts': check })).toEqual([]);
    });

    it('catches a sample that does not fit (the check is not empty)', () => {
        const types = 'export interface A {\n  readonly id: string;\n  count: number | null;\n}\n';
        const errors = compile({ 'types.ts': types, 'samples.ts': `import type { A } from './types';\nexport const a: A = { "id": 1, "count": null, "extra": true };` });
        expect(errors.join('\n')).toMatch(/number' is not assignable to type 'string'|'extra' does not exist/);
    });
});
