export type TestVerbosity = 'quiet' | 'minimal' | 'normal' | 'detailed' | 'diagnostic';

/** The MSBuild verbosity argument of the build before a test run (none for the build's own default, minimal) */
export function testBuildVerbosityArgs(verbosity: TestVerbosity): string[] {
    return verbosity === 'minimal' ? [] : [`-verbosity:${verbosity}`];
}

/** Whether a log message of the test app (Microsoft.Testing.Platform's server log level) reaches the test output */
export function showsTestAppLog(verbosity: TestVerbosity, level: string): boolean {
    switch (level) {
        case 'Trace': return verbosity === 'diagnostic';
        case 'Debug': return verbosity === 'detailed' || verbosity === 'diagnostic';
        case 'Information': return verbosity !== 'quiet';
        default: return true;
    }
}
