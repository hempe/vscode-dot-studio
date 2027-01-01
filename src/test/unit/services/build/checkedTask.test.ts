import { beforeEach, describe, expect, test, vi } from "vitest";
import * as fs from 'fs';
import * as path from 'path';

const run = { exitCode: 0 as number | undefined, log: undefined as string | undefined, files: [] as string[] };

vi.mock('vscode', () => ({}));
vi.mock('../../../../services/build/runTask', () => ({
    runTask: async (task: { errorLog: string }) => {
        run.files.push(task.errorLog);
        if (run.log !== undefined) fs.writeFileSync(task.errorLog, run.log);
        return run.exitCode;
    },
}));

import { errorLogLines, runCheckedTask } from '../../../../services/build/checkedTask';

const make = (errorLog: string) => ({ errorLog }) as never;

describe('runCheckedTask', () => {
    beforeEach(() => { run.exitCode = 0; run.log = undefined; run.files = []; });

    test('exit code 0 and an empty error log: succeeded', async () => {
        run.log = '';
        expect(await runCheckedTask(make)).toEqual({ exitCode: 0, errors: [], succeeded: true });
    });

    test('exit code 0 with an error logged: failed (Windows: VS Code reported 0 after error CONTAINER1013)', async () => {
        run.log = '     1>C:\\sdk\\Containers.targets(255,5): error CONTAINER1013: Failed to push to the output registry [C:\\src\\Cli.csproj]\r\n';
        const result = await runCheckedTask(make);
        expect(result.succeeded).toBe(false);
        expect(result.errors).toEqual(['1>C:\\sdk\\Containers.targets(255,5): error CONTAINER1013: Failed to push to the output registry [C:\\src\\Cli.csproj]']);
    });

    test('a non-zero or missing exit code fails, also with no log written (dotnet never got to MSBuild)', async () => {
        run.exitCode = 1;
        expect(await runCheckedTask(make)).toEqual({ exitCode: 1, errors: [], succeeded: false });
        run.exitCode = undefined;
        expect((await runCheckedTask(make)).succeeded).toBe(false);
    });

    test('the log goes into a folder of its own, removed afterwards', async () => {
        run.log = '';
        await runCheckedTask(make);
        expect(path.basename(run.files[0])).toBe('errors.log');
        expect(fs.existsSync(path.dirname(run.files[0]))).toBe(false);
    });
});

describe('errorLogLines', () => {
    test('each line that is not blank, CRLF or LF', () => {
        expect(errorLogLines('')).toEqual([]);
        expect(errorLogLines('\r\n  \n')).toEqual([]);
        expect(errorLogLines('a: error X1: one\r\n\r\nb: error : two\n')).toEqual(['a: error X1: one', 'b: error : two']);
    });
});
