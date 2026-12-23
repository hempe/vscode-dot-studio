import { sln } from '../../../core/utils';
import { createSolutionFileHandler } from '../../../handlers/createSolutionFileHandler';
import { SolutionFileHandler } from '../../../handlers/SolutionFileHandler';
import { SolutionXFileHandler } from '../../../handlers/SolutionXFileHandler';

// #101: Windows file systems ignore case, and App.SLN or App.SLNX occur there; every place that recognises a solution file uses sln()
describe('solution file type, whatever the case of the extension', () => {
    it.each([
        ['/repo/App.sln', '.sln'],
        ['/repo/App.SLN', '.sln'],
        ['C:\\repo\\App.Sln', '.sln'],
        ['/repo/App.slnx', '.slnx'],
        ['/repo/App.SLNX', '.slnx'],
        ['/repo/App.slnf', undefined],
        ['/repo/App.slnLaunch', undefined],
        ['/repo/App.csproj', undefined],
        ['/repo/sln', undefined],
    ])('%s is %s', (file, type) => {
        expect(sln(file)).toBe(type);
    });

    it('opens App.SLN and App.SLNX with their handlers', () => {
        expect(createSolutionFileHandler('/repo/App.SLN')).toBeInstanceOf(SolutionFileHandler);
        expect(createSolutionFileHandler('/repo/App.SLNX')).toBeInstanceOf(SolutionXFileHandler);
        expect(new SolutionFileHandler('/repo/App.Sln').fileType).toBe('.sln');
        expect(new SolutionXFileHandler('/repo/App.SlnX').fileType).toBe('.slnx');
    });
});
