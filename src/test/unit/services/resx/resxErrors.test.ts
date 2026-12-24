import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as path from 'path';

const translated = new Map<string, string>();
vi.mock('vscode', () => ({
    l10n: {
        t: (message: string, ...args: string[]) => (translated.get(message) ?? message).replace(/\{(\d+)\}/g, (_, index: string) => args[Number(index)]),
    },
}));

import { ResxError, ResxProblem, parseResx } from '../../../../services/resx/resxDocument';
import { resxErrorReason } from '../../../../services/resx/resxErrors';

/** The .resx reader's problems in the user's language: every code has a sentence, with an entry in both bundles */
describe('resxErrorReason', () => {
    const bundle = (name: string) => JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../../l10n', name), 'utf8')) as Record<string, string>;
    const english = bundle('bundle.l10n.json');
    const chinese = bundle('bundle.l10n.zh-cn.json');
    afterEach(() => { translated.clear(); });

    const problems: ResxProblem[] = [
        { code: 'missing', marker: '-->', line: 2, column: 7 },
        { code: 'badEndTag', line: 1, column: 7 },
        { code: 'unexpectedEndTag', name: 'data', line: 2, column: 1 },
        { code: 'badTag', line: 1, column: 7 },
        { code: 'unclosedTag', line: 1, column: 7 },
        { code: 'badAttribute', line: 1, column: 13 },
        { code: 'equalsExpected', line: 1, column: 18 },
        { code: 'quoteExpected', line: 1, column: 18 },
        { code: 'unclosedAttribute', line: 1, column: 18 },
        { code: 'notClosed', name: 'data', line: 2, column: 3 },
        { code: 'noResource', name: 'Nope' },
        { code: 'notString', name: 'Logo' },
        { code: 'noRoot' },
    ];

    it('gives every code its own sentence, with the details in it', () => {
        const texts = problems.map(problem => resxErrorReason(new ResxError(problem)));
        expect(new Set(texts).size).toBe(problems.length);
        expect(texts[0]).toBe('Line 2, column 7: --> is missing.');
        expect(texts[2]).toBe('Line 2, column 1: </data> does not close the open element.');
        expect(texts[10]).toBe('No resource named Nope.');
    });

    it('every sentence is in both bundles: the Chinese one is shown in Chinese', async () => {
        const keys: string[] = [];
        translated.clear();
        for (const problem of problems) {
            const spy = vi.spyOn((await import('vscode')).l10n, 't');
            resxErrorReason(new ResxError(problem));
            keys.push(spy.mock.calls[0][0] as unknown as string);
            spy.mockRestore();
        }
        for (const key of keys) {
            expect(english[key]).toBe(key);
            expect(chinese[key]).toBeTruthy();
        }
        for (const key of keys) {
            translated.set(key, chinese[key]);
        }
        expect(resxErrorReason(new ResxError({ code: 'unclosedTag', line: 3, column: 5 }))).toBe(chinese['Line {0}, column {1}: the tag is not closed.'].replace('{0}', '3').replace('{1}', '5'));
    });

    it('a real parse error reads as the sentence; other errors keep their message', () => {
        let error: unknown;
        try {
            parseResx('<root>\n  <data name="x">');
        } catch (caught) {
            error = caught;
        }
        expect(resxErrorReason(error)).toBe('Line 2, column 3: <data> is not closed.');
        expect(resxErrorReason(new Error('EACCES'))).toBe('EACCES');
    });
});
