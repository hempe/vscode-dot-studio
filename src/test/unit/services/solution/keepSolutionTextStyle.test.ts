import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { keepSolutionTextStyle } from '../../../../services/solution/keepSolutionTextStyle';

const BOM = '﻿';

describe('keepSolutionTextStyle (dotnet sln add/remove rewrite the whole file with LF and a BOM on Linux)', () => {
    let dir: string;
    let file: string;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-textstyle-'));
        file = path.join(dir, 'App.sln');
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('puts back CRLF line ends and leaves out a BOM the file did not have', async () => {
        fs.writeFileSync(file, '\r\nMicrosoft Visual Studio Solution File\r\nGlobal\r\nEndGlobal\r\n');
        const result = await keepSolutionTextStyle(file, async () => {
            fs.writeFileSync(file, `${BOM}\nMicrosoft Visual Studio Solution File\nProject\nEndProject\nGlobal\nEndGlobal\n`);
            return 42;
        });
        expect(result).toBe(42);
        expect(fs.readFileSync(file, 'utf8')).toBe('\r\nMicrosoft Visual Studio Solution File\r\nProject\r\nEndProject\r\nGlobal\r\nEndGlobal\r\n');
    });

    it('keeps a BOM the file had, and LF line ends', async () => {
        fs.writeFileSync(file, `${BOM}\nA\n`);
        await keepSolutionTextStyle(file, async () => fs.writeFileSync(file, `${BOM}\r\nA\r\nB\r\n`));
        expect(fs.readFileSync(file, 'utf8')).toBe(`${BOM}\nA\nB\n`);
    });

    it('does not touch a file the command left as it was styled', async () => {
        fs.writeFileSync(file, `${BOM}\r\nA\r\n`);
        await keepSolutionTextStyle(file, async () => fs.writeFileSync(file, `${BOM}\r\nA\r\nB\r\n`));
        expect(fs.readFileSync(file, 'utf8')).toBe(`${BOM}\r\nA\r\nB\r\n`);
    });

    it('passes on the failure of the command', async () => {
        fs.writeFileSync(file, 'A\r\n');
        await expect(keepSolutionTextStyle(file, async () => { throw new Error('refused'); })).rejects.toThrow('refused');
        expect(fs.readFileSync(file, 'utf8')).toBe('A\r\n');
    });

    it('runs the command when the file cannot be read before', async () => {
        const run = jest.fn(async () => undefined);
        await keepSolutionTextStyle(path.join(dir, 'missing.sln'), run);
        expect(run).toHaveBeenCalled();
    });
});
