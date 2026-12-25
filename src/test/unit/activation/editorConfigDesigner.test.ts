import { tabsForDesigner, type TabFacts } from '../../../activation/editorConfigDesigner';

const text = (uri: string, scheme = 'file'): TabFacts => ({ kind: 'text', uri, scheme, fileName: uri.split('/').pop() ?? '' });
const designer = (uri: string): TabFacts => ({ kind: 'designer', uri, scheme: 'file', fileName: uri.split('/').pop() ?? '' });

describe('tabsForDesigner: which .editorconfig text tabs open in the designer instead', () => {
    test('an .editorconfig file opened as text (Quick Open, a double-click, Add New Item)', () => {
        const tab = text('file:///work/.editorconfig');
        expect(tabsForDesigner([tab], [], [tab], new Set())).toEqual([tab]);
    });

    test('not other files, not diff editors or other schemes (git:, untitled)', () => {
        const other = text('file:///work/Program.cs');
        const git = text('git:/work/.editorconfig', 'git');
        const diff: TabFacts = { kind: 'other', uri: '', scheme: '', fileName: '' };
        expect(tabsForDesigner([other, git, diff], [], [other, git, diff], new Set())).toEqual([]);
    });

    test('a text tab next to the designer of the same file is the user\'s choice (Open in Text Editor), kept for the session', () => {
        const uri = 'file:///work/.editorconfig';
        const chosen = new Set<string>();
        expect(tabsForDesigner([text(uri)], [], [designer(uri), text(uri)], chosen)).toEqual([]);
        expect(chosen.has(uri)).toBe(true);
        // later, the designer closed: opening it as text again stays text
        expect(tabsForDesigner([text(uri)], [], [text(uri)], chosen)).toEqual([]);
    });

    test('Reopen Editor With... > Text Editor: the designer closed as the text opens is the user\'s choice too', () => {
        const uri = 'file:///work/.editorconfig';
        const chosen = new Set<string>();
        expect(tabsForDesigner([text(uri)], [designer(uri)], [text(uri)], chosen)).toEqual([]);
        expect(chosen.has(uri)).toBe(true);
    });

    test('the choice is per file', () => {
        const chosen = new Set(['file:///work/.editorconfig']);
        const other = text('file:///work/src/.editorconfig');
        expect(tabsForDesigner([other], [], [other], chosen)).toEqual([other]);
    });
});
