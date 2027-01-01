/**
 * src/test/e2e/resources.mjs: the RESOURCES lines run-check.mjs writes every PW_RESOURCES seconds (free memory and disk, the processes
 * with the most memory, the busiest since the line before, names there many times). A Windows lane that starved its runner left no
 * log (chain run 53180295297); these lines say what grew while it happens.
 */
import { resolve } from 'path';
import { pathToFileURL } from 'url';

const moduleUrl = pathToFileURL(resolve(__dirname, '../../e2e/resources.mjs')).href;
let m: any;
beforeAll(async () => { m = await import(moduleUrl); });

const GB = 2 ** 30;
const MB = 2 ** 20;

describe('e2e resources.mjs', () => {
    it('reads ps cputime in every form', () => {
        expect(m.cpuSeconds('00:01')).toBe(1);
        expect(m.cpuSeconds('01:02')).toBe(62);
        expect(m.cpuSeconds('1:00:00')).toBe(3600);
        expect(m.cpuSeconds('2-01:00:05')).toBe(2 * 86400 + 3605);
        expect(m.cpuSeconds('12.5')).toBe(12.5);
    });

    it('parses memory, disks and processes; names keep spaces, paths are cut to the name', () => {
        const s = m.parseSample([
            'MEM 2097152 16777216',
            'DISK C: 21474836480',
            'DISK D: 0',
            'P 10 1073741824 12.5 dotnet',
            'P 11 524288000 0:30 /usr/bin/Code Helper',
            'P 0 5 1 Idle',
            'garbage',
        ].join('\r\n'));
        expect(s.memFree).toBe(2 * GB);
        expect(s.memTotal).toBe(16 * GB);
        expect(s.disks).toEqual([{ name: 'C:', free: 20 * GB }]);
        expect(s.procs).toEqual([
            { pid: 10, bytes: GB, cpu: 12.5, name: 'dotnet' },
            { pid: 11, bytes: 500 * MB, cpu: 30, name: 'Code Helper' },
        ]);
    });

    it('says the biggest processes, the busiest since the sample before, and names there more than 5 times', () => {
        const before = m.parseSample(['MEM 1 2', 'P 1 100 10 node', 'P 2 100 0 dotnet'].join('\n'));
        const now = m.parseSample([
            'MEM 1048576 4194304',
            'DISK C: 1073741824',
            `P 1 ${200 * MB} 11 node`,
            `P 2 ${3 * GB} 60 dotnet`,
            ...Array.from({ length: 6 }, (_, i) => `P ${100 + i} ${MB} 0 MSBuild`),
        ].join('\n'));
        const line = m.resourceLine(now, { previous: before, seconds: 60, at: 120, top: 2 });
        expect(line).toBe('RESOURCES @120s memory free 1.0 of 4.0 GB; disk free C: 1.0 GB; memory: dotnet(2) 3072 MB, node(1) 200 MB; '
            + 'cpu: dotnet(2) 100%; count: MSBuild 6');
    });

    it('has no cpu part for the first sample, and says "-" when nothing was busy', () => {
        const s = m.parseSample('MEM 1 2\nP 1 10 5 node');
        expect(m.resourceLine(s)).not.toContain('cpu:');
        expect(m.resourceLine(s, { previous: s, seconds: 60 })).toContain('cpu: -');
    });
});
