import { waitFor } from '@testing-library/react';
import { PackageUpdateNotes } from './packageUpdateNotes';

// Dependencies > Packages notes a newer version next to a package ("4.3.0 available"), from the same answer as the NuGet manager's
// Updates tab; asked in the background when Packages opens, once per project until the project changes
describe('PackageUpdateNotes', () => {
    const project = '/repo/App/App.csproj';
    const setup = (on = true, outdated = [{ id: 'Serilog', latest: '4.3.0' }]) => {
        const asked: string[] = [];
        const changed: string[] = [];
        let answer: (value: { id: string; latest: string }[]) => void = () => { };
        const notes = new PackageUpdateNotes(() => on, projectPath => {
            asked.push(projectPath);
            return new Promise(resolve => { answer = resolve; });
        });
        notes.onDidChange(projectPath => changed.push(projectPath));
        return { notes, asked, changed, reply: () => answer(outdated) };
    };

    it('has no note before the answer, asks once in the background, then notes the newer version', async () => {
        const { notes, asked, changed, reply } = setup();
        expect(notes.noteFor(project, 'Serilog')).toBeUndefined();
        notes.noteFor(project, 'Serilog');
        expect(asked).toEqual([project]);
        reply();
        await waitFor(() => expect(changed).toEqual([project]));
        expect(notes.noteFor(project, 'serilog')).toBe('4.3.0');
        expect(notes.noteFor(project, 'Newtonsoft.Json')).toBeUndefined();
        expect(asked).toEqual([project]);
    });

    it('asks again after the project changed (an update, a restore)', async () => {
        const { notes, asked, changed, reply } = setup();
        notes.noteFor(project, 'Serilog');
        reply();
        await waitFor(() => expect(changed).toEqual([project]));
        notes.invalidate(project);
        notes.noteFor(project, 'Serilog');
        expect(asked).toEqual([project, project]);
    });

    it('asks nothing when the setting is off', () => {
        const { notes, asked } = setup(false);
        expect(notes.noteFor(project, 'Serilog')).toBeUndefined();
        expect(asked).toEqual([]);
    });

    it('a failed answer notes nothing and asks again the next time', async () => {
        const asked: string[] = [];
        const notes = new PackageUpdateNotes(() => true, async projectPath => { asked.push(projectPath); throw new Error('offline'); });
        notes.noteFor(project, 'Serilog');
        // once the failed answer is through, the next look asks again (until then a look asks nothing)
        await waitFor(() => {
            expect(notes.noteFor(project, 'Serilog')).toBeUndefined();
            expect(asked).toEqual([project, project]);
        });
    });
});
