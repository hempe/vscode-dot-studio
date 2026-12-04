import { copyName } from './copyName';

describe('copyName (a copy pasted into its own folder, as Visual Studio names it)', () => {
    const none = () => false;

    it('puts " - Copy" before the extension', () => {
        expect(copyName('Program.cs', none)).toBe('Program - Copy.cs');
    });

    it('counts on from (2) while the name is taken', () => {
        const taken = new Set(['Program - Copy.cs', 'Program - Copy (2).cs']);
        expect(copyName('Program.cs', name => taken.has(name))).toBe('Program - Copy (3).cs');
    });

    it('keeps only the last extension apart (Index.cshtml.cs)', () => {
        expect(copyName('Index.cshtml.cs', none)).toBe('Index.cshtml - Copy.cs');
    });

    it('names a folder or a file without extension "Name - Copy"', () => {
        expect(copyName('Models', none)).toBe('Models - Copy');
    });

    it('treats a dot file as a name without extension (.editorconfig)', () => {
        expect(copyName('.editorconfig', none)).toBe('.editorconfig - Copy');
    });
});
