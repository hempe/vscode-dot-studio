import { dynamicVariable, DynamicDeps, formatDotnetDate, splitArguments } from './dynamicVariables';

// 2024-01-17 22:59:55.534 UTC, in a time zone 8 hours behind UTC
const now = new Date(Date.UTC(2024, 0, 17, 22, 59, 55, 534));
const deps = (overrides: Partial<DynamicDeps> = {}): DynamicDeps => ({
    now: () => now,
    timezoneOffsetMinutes: () => 480,
    random: () => 0.5,
    guid: () => '0f8fad5b-d9cb-469f-a165-70867728950e',
    processEnv: name => (name === 'USERNAME' ? 'alice' : undefined),
    dotenv: name => (name === 'USERNAME' ? 'userFromDotenv' : undefined),
    ...overrides,
});

describe('splitArguments', () => {
    it('splits on spaces and keeps quoted text together', () => {
        expect(splitArguments('$datetime "dd-MM-yyyy" -1 y')).toEqual(['$datetime', 'dd-MM-yyyy', '-1', 'y']);
    });
});

describe('dynamicVariable', () => {
    it('$guid', () => {
        expect(dynamicVariable('$guid', deps())).toBe('0f8fad5b-d9cb-469f-a165-70867728950e');
    });

    it('$randomInt with and without its range (max exclusive, as .NET Random.Next)', () => {
        expect(dynamicVariable('$randomInt 10 20', deps())).toBe('15');
        expect(dynamicVariable('$randomInt 10 20', deps({ random: () => 0.9999 }))).toBe('19');
        expect(Number(dynamicVariable('$randomInt', deps()))).toBe(1073741823);
    });

    it('$datetime in Visual Studio\'s formats, in UTC', () => {
        expect(dynamicVariable('$datetime iso8601', deps())).toBe('2024-01-17T22:59:55.5340000+00:00');
        expect(dynamicVariable('$datetime rfc1123', deps())).toBe('Wed, 17 Jan 2024 22:59:55 GMT');
        expect(dynamicVariable('$datetime "dd-MM-yyyy"', deps())).toBe('17-01-2024');
        expect(dynamicVariable('$datetime', deps())).toBe('2024-01-17T22:59:55.5340000+00:00');
    });

    it('$localDatetime in the local time zone', () => {
        expect(dynamicVariable('$localDatetime iso8601', deps())).toBe('2024-01-17T14:59:55.5340000-08:00');
        expect(dynamicVariable('$localDatetime rfc1123', deps())).toBe('Wed, 17 Jan 2024 14:59:55 -08');
    });

    it('offsets: a number and a unit', () => {
        expect(dynamicVariable('$datetime "dd-MM-yyyy" -1 y', deps())).toBe('17-01-2023');
        expect(dynamicVariable('$datetime rfc1123 1 d', deps())).toBe('Thu, 18 Jan 2024 22:59:55 GMT');
        expect(dynamicVariable('$timestamp', deps())).toBe('1705532395');
        expect(dynamicVariable('$timestamp 1 h', deps())).toBe('1705535995');
        expect(dynamicVariable('$datetime "yyyy-MM-dd" 1 M', deps())).toBe('2024-02-17');
        expect(dynamicVariable('$datetime "HH:mm" 30 m', deps())).toBe('23:29');
    });

    it('$processEnv and $dotenv', () => {
        expect(dynamicVariable('$processEnv USERNAME', deps())).toBe('alice');
        expect(dynamicVariable('$dotenv USERNAME', deps())).toBe('userFromDotenv');
        expect(() => dynamicVariable('$processEnv NOPE', deps())).toThrow(/NOPE/);
    });

    it('an unknown function is an error', () => {
        expect(() => dynamicVariable('$what', deps())).toThrow(/\$what/);
    });
});

describe('formatDotnetDate', () => {
    it('knows .NET\'s custom format specifiers', () => {
        const date = new Date(Date.UTC(2024, 0, 7, 9, 5, 3, 45));
        expect(formatDotnetDate(date, 0, 'yyyy-MM-dd HH:mm:ss.fff')).toBe('2024-01-07 09:05:03.045');
        expect(formatDotnetDate(date, 0, 'd/M/yy h tt')).toBe('7/1/24 9 AM');
        expect(formatDotnetDate(date, 0, 'dddd, MMMM d')).toBe('Sunday, January 7');
        expect(formatDotnetDate(date, 0, "'at' HH")).toBe('at 09');
        expect(formatDotnetDate(date, -120, 'HH zzz')).toBe('11 +02:00');
    });
});
