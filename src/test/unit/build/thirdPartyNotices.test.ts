// The bundles ship with the licence notices of the npm packages in them (review A7-3)
import * as path from 'path';
const { packageRootOf } = require('../../../../scripts/thirdPartyNotices');

describe('packageRootOf', () => {
    const sep = path.sep;
    const modules = `${sep}repo${sep}node_modules${sep}`;

    it('finds the package of a file', () => {
        expect(packageRootOf(`${modules}semver${sep}functions${sep}gt.js`)).toBe(`${modules}semver`);
    });

    it('keeps the scope of a scoped package', () => {
        expect(packageRootOf(`${modules}@vscode${sep}codicons${sep}dist${sep}codicon.css`)).toBe(`${modules}@vscode${sep}codicons`);
    });

    it('uses the innermost node_modules of a nested dependency', () => {
        expect(packageRootOf(`${modules}glob${sep}node_modules${sep}minimatch${sep}index.js`)).toBe(`${modules}glob${sep}node_modules${sep}minimatch`);
    });

    it('ignores our own files', () => {
        expect(packageRootOf(`${sep}repo${sep}src${sep}extension.ts`)).toBeUndefined();
    });
});

describe('notices of code ported from other projects', () => {
    it('names C# Solution Explorer with its MIT licence in both bundles', () => {
        const { PORTED } = require('../../../../webpack.config.notices');
        expect(PORTED).toContain('C# Solution Explorer');
        expect(PORTED).toContain('Copyright (c) 2026 jomblebee');
        expect(PORTED).toContain('Permission is hereby granted, free of charge');
    });

    it('names vscode-solution-explorer with its MIT licence (the .sln grammar)', () => {
        const { PORTED } = require('../../../../webpack.config.notices');
        expect(PORTED).toContain('https://github.com/fernandoescolar/vscode-solution-explorer');
        expect(PORTED).toContain('Copyright (c) 2021 Fernando Escolar');
    });
});

describe('the .sln language (highlighting from vscode-solution-explorer)', () => {
    const root = require('path').join(__dirname, '../../../..');
    const fs = require('fs');
    const pkg = JSON.parse(fs.readFileSync(require('path').join(root, 'package.json'), 'utf8'));

    it('contributes the language sln for .sln files with its grammar', () => {
        const language = pkg.contributes.languages.find((l: { id: string }) => l.id === 'sln');
        expect(language).toEqual(expect.objectContaining({ extensions: ['.sln'] }));
        const grammar = pkg.contributes.grammars.find((g: { language: string }) => g.language === 'sln');
        expect(grammar).toEqual(expect.objectContaining({ scopeName: 'source.solution' }));
        expect(fs.existsSync(require('path').join(root, grammar.path))).toBe(true);
        expect(fs.existsSync(require('path').join(root, language.configuration))).toBe(true);
    });

    it('ships the grammar files in the package', () => {
        const ignore = fs.readFileSync(require('path').join(root, '.vscodeignore'), 'utf8');
        expect(ignore).toMatch(/^!syntaxes\/\*\*$/m);
    });
});
