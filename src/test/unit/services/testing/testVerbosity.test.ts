import { showsTestAppLog, testBuildVerbosityArgs } from '../../../../services/testing/testVerbosity';

describe('test output verbosity', () => {
    it('is the verbosity of the build before the tests, minimal being the build default', () => {
        expect(testBuildVerbosityArgs('minimal')).toEqual([]);
        expect(testBuildVerbosityArgs('quiet')).toEqual(['-verbosity:quiet']);
        expect(testBuildVerbosityArgs('normal')).toEqual(['-verbosity:normal']);
        expect(testBuildVerbosityArgs('detailed')).toEqual(['-verbosity:detailed']);
        expect(testBuildVerbosityArgs('diagnostic')).toEqual(['-verbosity:diagnostic']);
    });

    it('shows the Debug log of the test app from detailed and the Trace log at diagnostic only', () => {
        expect(showsTestAppLog('minimal', 'Debug')).toBe(false);
        expect(showsTestAppLog('normal', 'Trace')).toBe(false);
        expect(showsTestAppLog('detailed', 'Debug')).toBe(true);
        expect(showsTestAppLog('detailed', 'Trace')).toBe(false);
        expect(showsTestAppLog('diagnostic', 'Trace')).toBe(true);
    });

    it('always shows warnings and errors, and information except at quiet', () => {
        expect(showsTestAppLog('minimal', 'Information')).toBe(true);
        expect(showsTestAppLog('quiet', 'Information')).toBe(false);
        expect(showsTestAppLog('quiet', 'Warning')).toBe(true);
        expect(showsTestAppLog('quiet', 'Error')).toBe(true);
        expect(showsTestAppLog('quiet', 'Critical')).toBe(true);
    });
});
