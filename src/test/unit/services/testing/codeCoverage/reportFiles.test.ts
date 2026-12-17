import { isCoverageReport, reportFolderName, reportWatchGlob } from '../../../../../services/testing/codeCoverage/reportFiles';

describe('reportWatchGlob', () => {
    it('watches the file name anywhere; the whole glob is checked by isCoverageReport', () => {
        expect(reportWatchGlob('**/TestResults/**/coverage.cobertura.xml')).toBe('**/coverage.cobertura.xml');
        expect(reportWatchGlob('coverage/*.cobertura.xml')).toBe('**/*.cobertura.xml');
        expect(reportWatchGlob('**/*.xml')).toBe('**/*.xml');
    });
});

describe('reportFolderName', () => {
    it('the first folder of the glob without wildcards: a new one of that name is searched (its reports are not reported)', () => {
        expect(reportFolderName('**/TestResults/**/coverage.cobertura.xml')).toBe('TestResults');
        expect(reportFolderName('out/coverage/*.xml')).toBe('out');
        expect(reportFolderName('**/*.cobertura.xml')).toBeUndefined();
    });
});

describe('isCoverageReport', () => {
    const glob = '**/TestResults/**/coverage.cobertura.xml';

    it('matches the setting\'s glob against the path in the workspace folder, also with \\ as separator', () => {
        expect(isCoverageReport('TestResults/a1b2/coverage.cobertura.xml', glob)).toBe(true);
        expect(isCoverageReport('tests/TestResults/a1b2/In/host/coverage.cobertura.xml', glob)).toBe(true);
        expect(isCoverageReport('TestResults\\a1b2\\coverage.cobertura.xml', glob)).toBe(true);
    });

    it('not other files with the name', () => {
        expect(isCoverageReport('Calc/coverage.cobertura.xml', glob)).toBe(false);
        expect(isCoverageReport('TestResults/a1b2/coverage.opencover.xml', glob)).toBe(false);
    });
});
