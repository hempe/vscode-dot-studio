import * as path from 'path';
import { coverageCounts, mergeCoverage, parseCobertura, sourceLines, statementSpan } from '../../../../../services/testing/codeCoverage/cobertura';

/** coverlet.collector's shape: sources `/`, file names relative to it, the lines once per method and once per class */
const net8 = `<?xml version="1.0" encoding="utf-8"?>
<coverage line-rate="0.4" version="1.9">
  <sources>
    <source>/</source>
  </sources>
  <packages>
    <package name="Calc">
      <classes>
        <class name="Calc.Calculator" filename="repo/Calc/Calculator.cs">
          <methods>
            <method name="Add">
              <lines>
                <line number="6" hits="1" branch="False" />
                <line number="7" hits="1" branch="False" />
              </lines>
            </method>
            <method name="Multiply">
              <lines>
                <line number="17" hits="0" branch="False" />
              </lines>
            </method>
            <method name="Divide">
              <lines>
                <line number="24" hits="0" branch="True" condition-coverage="0% (0/2)">
                  <conditions>
                    <condition number="7" type="jump" coverage="0%" />
                  </conditions>
                </line>
              </lines>
            </method>
          </methods>
          <lines>
            <line number="6" hits="1" branch="False" />
            <line number="7" hits="1" branch="False" />
            <line number="17" hits="0" branch="False" />
            <line number="24" hits="0" branch="True" condition-coverage="0% (0/2)">
              <conditions>
                <condition number="7" type="jump" coverage="0%" />
              </conditions>
            </line>
          </lines>
        </class>
      </classes>
    </package>
  </packages>
</coverage>`;

/** The same project tested on net10.0: Multiply ran there, one branch of Divide too */
const net10 = net8
    .replace(/<line number="17" hits="0"/g, '<line number="17" hits="2"')
    .replace(/<line number="24" hits="0" branch="True" condition-coverage="0% \(0\/2\)"/g, '<line number="24" hits="1" branch="True" condition-coverage="50% (1/2)"');

/** Microsoft's collector: absolute file names, no sources */
const microsoft = `﻿<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<coverage line-rate="0.2" version="1.9">
  <packages>
    <package name="Calc">
      <classes>
        <class name="Calc.Calculator" filename="/repo/Calc/Calculator.cs">
          <methods />
          <lines>
            <line number="11" hits="0" branch="False" />
          </lines>
        </class>
        <class name="Calc.Other" filename="/repo/Calc/Other.cs">
          <lines>
            <line number="3" hits="5" branch="False" />
          </lines>
        </class>
      </classes>
    </package>
  </packages>
</coverage>`;

const file = (p: string) => path.normalize(p);
const lines = (report: Map<string, Map<number, unknown>>, p: string) => Object.fromEntries(report.get(file(p)) ?? []);

describe('parseCobertura', () => {
    it('reads the lines of each file, relative names joined to the source, a line listed twice once', () => {
        const report = parseCobertura(net8);
        expect([...report.keys()]).toEqual([file('/repo/Calc/Calculator.cs')]);
        expect(lines(report, '/repo/Calc/Calculator.cs')).toEqual({
            6: { hits: 1 },
            7: { hits: 1 },
            17: { hits: 0 },
            24: { hits: 0, branches: { covered: 0, total: 2 } },
        });
    });

    it('takes absolute file names as they are', () => {
        const report = parseCobertura(microsoft);
        expect([...report.keys()].sort()).toEqual([file('/repo/Calc/Calculator.cs'), file('/repo/Calc/Other.cs')]);
        expect(lines(report, '/repo/Calc/Other.cs')).toEqual({ 3: { hits: 5 } });
    });

    it('joins a relative name to the source where the file exists (coverlet.MTP: a source per project folder)', () => {
        const xml = `<coverage><sources><source>/repo/Lib/</source><source>/repo/Calc/</source></sources><packages><package><classes>
            <class name="Calc.Calculator" filename="Calculator.cs"><lines><line number="6" hits="1" branch="False" /></lines></class>
            </classes></package></packages></coverage>`;
        const report = parseCobertura(xml, f => f === file('/repo/Calc/Calculator.cs'));
        expect([...report.keys()]).toEqual([file('/repo/Calc/Calculator.cs')]);
    });

    it('reads nothing from a file that is not Cobertura', () => {
        expect(parseCobertura('<RunSettings />').size).toBe(0);
    });
});

describe('statementSpan', () => {
    // Calculator.cs of the fixture as a Windows checkout has it (CRLF)
    const crlf = ['namespace Calc;', '', 'public static class Calculator', '{', '    public static int Divide(int a, int b)', '    {', '        if (b == 0)', '        {',
        '            throw new System.DivideByZeroException();', '        }', '        return a / b;', '    }', '}', ''].join('\r\n');

    it('the code of a line without its indentation and without the \\r of CRLF', () => {
        expect(statementSpan(sourceLines(crlf), 6)).toEqual({ start: 4, end: 5 });
        expect(statementSpan(sourceLines(crlf), 7)).toEqual({ start: 8, end: 19 });
        expect(statementSpan(sourceLines(crlf), 9)).toEqual({ start: 12, end: 53 });
        expect(statementSpan(sourceLines(crlf.replace(/\r\n/g, '\n')), 9)).toEqual({ start: 12, end: 53 });
    });

    it('none for an empty line or one past the end (the whole line is marked then)', () => {
        expect(statementSpan(sourceLines(crlf), 2)).toBeUndefined();
        expect(statementSpan(sourceLines(crlf), 40)).toBeUndefined();
    });
});

describe('mergeCoverage', () => {
    it('is a union: a line hit on any target framework is covered, its branches the most covered', () => {
        const merged = mergeCoverage([parseCobertura(net8), parseCobertura(net10), parseCobertura(microsoft)]);
        expect(lines(merged, '/repo/Calc/Calculator.cs')).toEqual({
            6: { hits: 2 },
            7: { hits: 2 },
            11: { hits: 0 },
            17: { hits: 2 },
            24: { hits: 1, branches: { covered: 1, total: 2 } },
        });
        expect(lines(merged, '/repo/Calc/Other.cs')).toEqual({ 3: { hits: 5 } });
    });

    it('counts covered lines and branches of a file', () => {
        const merged = mergeCoverage([parseCobertura(net8), parseCobertura(net10)]);
        expect(coverageCounts(merged.get(file('/repo/Calc/Calculator.cs'))!)).toEqual({ covered: 4, total: 4, branchesCovered: 1, branches: 2 });
        expect(coverageCounts(parseCobertura(net8).get(file('/repo/Calc/Calculator.cs'))!)).toEqual({ covered: 2, total: 4, branchesCovered: 0, branches: 2 });
    });
});
