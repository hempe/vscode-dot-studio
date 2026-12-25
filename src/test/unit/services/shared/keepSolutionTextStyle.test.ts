import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { keepSolutionTextStyle } from '../../../../services/shared/keepSolutionTextStyle';

const BOM = '﻿';

describe('keepSolutionTextStyle (dotnet sln add/remove rewrite the whole file with LF and a BOM on Linux)', () => {
    let dir: string;
    let file: string;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-textstyle-'));
        file = path.join(dir, 'App.sln');
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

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

    it('puts back the XML declaration, BOM and CRLF of a .slnx (dotnet drops the declaration and the BOM, leaving a blank first line)', async () => {
        const slnx = path.join(dir, 'App.slnx');
        fs.writeFileSync(slnx, `${BOM}<?xml version="1.0" encoding="utf-8"?>\r\n<Solution>\r\n  <Project Path="A/A.csproj" />\r\n</Solution>\r\n`);
        await keepSolutionTextStyle(slnx, async () => fs.writeFileSync(slnx, '\n<Solution>\n  <Project Path="A/A.csproj" />\n  <Project Path="B/B.csproj" />\n</Solution>\n'));
        expect(fs.readFileSync(slnx, 'utf8')).toBe(`${BOM}<?xml version="1.0" encoding="utf-8"?>\r\n<Solution>\r\n  <Project Path="A/A.csproj" />\r\n  <Project Path="B/B.csproj" />\r\n</Solution>\r\n`);
    });

    it('puts back an XML declaration on the same line as the root element', async () => {
        const slnx = path.join(dir, 'App.slnx');
        fs.writeFileSync(slnx, '<?xml version="1.0"?><Solution>\n</Solution>\n');
        await keepSolutionTextStyle(slnx, async () => fs.writeFileSync(slnx, '<Solution>\n  <Project Path="B/B.csproj" />\n</Solution>\n'));
        expect(fs.readFileSync(slnx, 'utf8')).toBe('<?xml version="1.0"?><Solution>\n  <Project Path="B/B.csproj" />\n</Solution>\n');
    });

    it('adds no XML declaration to a .slnx that had none', async () => {
        const slnx = path.join(dir, 'App.slnx');
        fs.writeFileSync(slnx, '<Solution>\r\n</Solution>\r\n');
        await keepSolutionTextStyle(slnx, async () => fs.writeFileSync(slnx, '<Solution>\n  <Project Path="B/B.csproj" />\n</Solution>\n'));
        expect(fs.readFileSync(slnx, 'utf8')).toBe('<Solution>\r\n  <Project Path="B/B.csproj" />\r\n</Solution>\r\n');
    });

    it('passes on the failure of the command', async () => {
        fs.writeFileSync(file, 'A\r\n');
        await expect(keepSolutionTextStyle(file, async () => { throw new Error('refused'); })).rejects.toThrow('refused');
        expect(fs.readFileSync(file, 'utf8')).toBe('A\r\n');
    });

    it('runs the command when the file cannot be read before', async () => {
        const run = vi.fn(async () => undefined);
        await keepSolutionTextStyle(path.join(dir, 'missing.sln'), run);
        expect(run).toHaveBeenCalled();
    });
});
