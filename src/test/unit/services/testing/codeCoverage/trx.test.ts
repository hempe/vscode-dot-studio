import { parseTrx } from '../../../../../services/testing/codeCoverage/trx';

/** `dotnet test --logger trx` of an xUnit v3 project (VSTest), shortened, with a failed and a skipped test added */
const trx = `﻿<?xml version="1.0" encoding="utf-8"?>
<TestRun id="b9de5558-5fc4-4e0c-87bb-388f6e0ed9b6" name="@Ideapad 2026-12-11 19:28:32" xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">
  <Results>
    <UnitTestResult executionId="11d7950a" testId="f4d9e5b1-f756-dfaa-eb71-dd2f478f4686" testName="Calc.Tests.CalculatorTests.Adds" duration="00:00:00.0001030" outcome="Passed" />
    <UnitTestResult executionId="2fb1d999" testId="9e030657-272e-95ad-2972-6331e3e649d7" testName="Calc.Tests.CalculatorTests.Fails(a: 1)" duration="00:00:01.5000000" outcome="Failed">
      <Output>
        <StdOut>written &amp; read</StdOut>
        <ErrorInfo>
          <Message>Assert.Equal() Failure: Values differ&#xD;
Expected: 3&#xD;
Actual:   4</Message>
          <StackTrace>   at Calc.Tests.CalculatorTests.Fails() in /repo/Calc.Tests/CalculatorTests.cs:line 12</StackTrace>
        </ErrorInfo>
      </Output>
    </UnitTestResult>
    <UnitTestResult executionId="a1fcf671" testId="1132d866-e47d-c5fa-4434-41dc7a68b1d3" testName="Calc.Tests.CalculatorTests.Later" outcome="NotExecuted" />
  </Results>
  <TestDefinitions>
    <UnitTest name="Calc.Tests.CalculatorTests.Later" id="1132d866-e47d-c5fa-4434-41dc7a68b1d3">
      <TestMethod codeBase="/repo/Calc.Tests/bin/Debug/net8.0/Calc.Tests.dll" className="Calc.Tests.CalculatorTests" name="Later" />
    </UnitTest>
    <UnitTest name="Calc.Tests.CalculatorTests.Fails(a: 1)" id="9e030657-272e-95ad-2972-6331e3e649d7">
      <TestMethod codeBase="/repo/Calc.Tests/bin/Debug/net8.0/Calc.Tests.dll" className="Calc.Tests.CalculatorTests" name="Fails" />
    </UnitTest>
    <UnitTest name="Calc.Tests.CalculatorTests.Adds" id="f4d9e5b1-f756-dfaa-eb71-dd2f478f4686">
      <TestMethod codeBase="/repo/Calc.Tests/bin/Debug/net8.0/Calc.Tests.dll" className="Calc.Tests.CalculatorTests" name="Adds" />
    </UnitTest>
  </TestDefinitions>
</TestRun>`;

describe('parseTrx', () => {
    it('gives each result as a test node with the VSTest test case id, outcome, duration and failure', () => {
        expect(parseTrx(trx)).toEqual([
            {
                fullyQualifiedName: 'Calc.Tests.CalculatorTests.Adds',
                node: { uid: 'f4d9e5b1-f756-dfaa-eb71-dd2f478f4686', 'display-name': 'Calc.Tests.CalculatorTests.Adds', 'execution-state': 'passed', 'time.duration-ms': 0.103 },
            },
            {
                fullyQualifiedName: 'Calc.Tests.CalculatorTests.Fails',
                node: {
                    uid: '9e030657-272e-95ad-2972-6331e3e649d7', 'display-name': 'Calc.Tests.CalculatorTests.Fails(a: 1)', 'execution-state': 'failed', 'time.duration-ms': 1500,
                    'error.message': 'Assert.Equal() Failure: Values differ\r\nExpected: 3\r\nActual:   4',
                    'error.stacktrace': '   at Calc.Tests.CalculatorTests.Fails() in /repo/Calc.Tests/CalculatorTests.cs:line 12',
                    standardOutput: 'written & read',
                },
            },
            {
                fullyQualifiedName: 'Calc.Tests.CalculatorTests.Later',
                node: { uid: '1132d866-e47d-c5fa-4434-41dc7a68b1d3', 'display-name': 'Calc.Tests.CalculatorTests.Later', 'execution-state': 'skipped' },
            },
        ]);
    });

    it('reads nothing from a file that is not TRX', () => {
        expect(parseTrx('<coverage />')).toEqual([]);
    });
});
