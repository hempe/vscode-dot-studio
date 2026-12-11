import type { TestNode } from '../testingPlatformClient';

/** A result of a TRX file (`dotnet test --logger trx`) */
export interface TrxResult {
    readonly node: TestNode;
    /** `className.name` of its test method: matches the test when the id doesn't */
    readonly fullyQualifiedName: string;
}

const unescapeXml = (value: string) => value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(Number(decimal)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

const attribute = (attributes: string, name: string) => {
    const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(attributes);
    return match ? unescapeXml(match[1]) : undefined;
};

const element = (xml: string, name: string) => {
    const match = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}\\s*>`).exec(xml);
    return match ? unescapeXml(match[1]) : undefined;
};

const STATES: Readonly<Record<string, string>> = {
    Passed: 'passed', Failed: 'failed', NotExecuted: 'skipped', Inconclusive: 'skipped', Timeout: 'timed-out', Aborted: 'cancelled', Error: 'error',
};

/** `hh:mm:ss.fffffff` in milliseconds */
function milliseconds(duration: string | undefined): number | undefined {
    const match = /^(\d+):(\d+):(\d+(?:\.\d+)?)$/.exec(duration ?? '');
    return match ? Math.round(((Number(match[1]) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1e6) / 1e3 : undefined;
}

/** The results of a TRX file as test nodes, keyed by VSTest's test case id (`testId`) as the Test Explorer's VSTest items are */
export function parseTrx(xml: string): TrxResult[] {
    const methods = new Map<string, string>();
    for (const test of xml.matchAll(/<UnitTest\b([^>]*)>([\s\S]*?)<\/UnitTest\s*>/g)) {
        const id = attribute(test[1], 'id');
        const method = /<TestMethod\b([^>]*)\/?>/.exec(test[2]);
        const className = method && attribute(method[1], 'className');
        const name = method && attribute(method[1], 'name');
        if (id && className && name) {
            methods.set(id, `${className}.${name}`);
        }
    }
    const results: TrxResult[] = [];
    for (const result of xml.matchAll(/<UnitTestResult\b([^>]*?)(?:\/>|>([\s\S]*?)<\/UnitTestResult\s*>)/g)) {
        const uid = attribute(result[1], 'testId');
        const name = attribute(result[1], 'testName') ?? '';
        if (!uid) {
            continue;
        }
        const body = result[2] ?? '';
        const duration = milliseconds(attribute(result[1], 'duration'));
        const message = element(body, 'Message');
        const stackTrace = element(body, 'StackTrace');
        const standardOutput = element(body, 'StdOut');
        const standardError = element(body, 'StdErr');
        results.push({
            fullyQualifiedName: methods.get(uid) ?? name.replace(/\(.*$/, ''),
            node: {
                uid,
                'display-name': name,
                'execution-state': STATES[attribute(result[1], 'outcome') ?? ''] ?? 'error',
                ...(duration !== undefined ? { 'time.duration-ms': duration } : {}),
                ...(message ? { 'error.message': message } : {}),
                ...(stackTrace ? { 'error.stacktrace': stackTrace } : {}),
                ...(standardOutput ? { standardOutput } : {}),
                ...(standardError ? { standardError } : {}),
            },
        });
    }
    return results;
}
