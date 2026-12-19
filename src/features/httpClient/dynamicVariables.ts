// The {{$…}} functions of Visual Studio's .http files: $randomInt, $datetime, $localDatetime, $timestamp, $guid, $processEnv and $dotenv
// (https://learn.microsoft.com/aspnet/core/test/http-files). Clock, randomness and environment come in (unit-tested).
import { t } from '../../core/i18n';

export interface DynamicDeps {
    now(): Date;
    /** As Date.getTimezoneOffset: minutes behind UTC (480 for UTC-8) */
    timezoneOffsetMinutes(date: Date): number;
    /** In [0, 1) */
    random(): number;
    guid(): string;
    processEnv(name: string): string | undefined;
    dotenv(name: string): string | undefined;
}

/** The words of a function call; "quoted text" stays one word */
export function splitArguments(text: string): string[] {
    return [...text.matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2]);
}

const INT_MAX = 2147483647;

/** The value of `{{$…}}` (its text without the braces); throws with a message for the user when it has none */
export function dynamicVariable(text: string, deps: DynamicDeps): string {
    const [name, ...args] = splitArguments(text.trim());
    switch (name) {
        case '$guid':
            return deps.guid();
        case '$randomInt': {
            const min = args.length >= 1 ? Number(args[0]) : 0;
            const max = args.length >= 2 ? Number(args[1]) : INT_MAX;
            if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
                throw new Error(t('{0}: the range is not two whole numbers, the first not greater than the second', text.trim()));
            }
            return String(min + Math.floor(deps.random() * (max - min)));
        }
        case '$timestamp': {
            const date = withOffset(deps.now(), args, text);
            return String(Math.floor(date.getTime() / 1000));
        }
        case '$datetime':
        case '$localDatetime': {
            const [format, ...offset] = args;
            const formatGiven = format !== undefined && !/^[-+]?\d+$/.test(format);
            const date = withOffset(deps.now(), formatGiven ? offset : args, text);
            const zone = name === '$datetime' ? 0 : deps.timezoneOffsetMinutes(date);
            return formatDate(date, zone, formatGiven ? format : 'iso8601', name === '$localDatetime');
        }
        case '$processEnv':
        case '$dotenv': {
            const variable = args[0];
            const value = variable === undefined ? undefined : name === '$processEnv' ? deps.processEnv(variable) : deps.dotenv(variable);
            if (value === undefined) {
                throw new Error(name === '$processEnv'
                    ? t('The environment variable {0} is not set', variable ?? '')
                    : t('{0} is not defined in a .env file', variable ?? ''));
            }
            return value;
        }
        default:
            throw new Error(t('Unknown function {0}', name ?? text));
    }
}

function withOffset(date: Date, args: string[], text: string): Date {
    if (!args.length) {
        return date;
    }
    const amount = Number(args[0]);
    const unit = args[1];
    if (args.length !== 2 || !Number.isInteger(amount) || !unit || !/^(ms|s|m|h|d|w|M|y)$/.test(unit)) {
        throw new Error(t('{0}: an offset is a whole number and one of the units ms, s, m, h, d, w, M, y', text.trim()));
    }
    const result = new Date(date.getTime());
    const factors: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
    if (unit === 'M') {
        result.setUTCMonth(result.getUTCMonth() + amount);
    } else if (unit === 'y') {
        result.setUTCFullYear(result.getUTCFullYear() + amount);
    } else {
        result.setTime(result.getTime() + amount * factors[unit]);
    }
    return result;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (value: number, width: number) => String(Math.abs(value)).padStart(width, '0');

function zoneText(zoneMinutes: number, withMinutes: boolean, width = 2): string {
    const east = -zoneMinutes;
    const sign = east < 0 ? '-' : '+';
    return `${sign}${pad(Math.floor(Math.abs(east) / 60), width)}${withMinutes ? `:${pad(Math.abs(east) % 60, 2)}` : ''}`;
}

function formatDate(date: Date, zoneMinutes: number, format: string, local: boolean): string {
    if (format === 'iso8601') {
        // .NET's round-trip format: seven digits of fractions and the offset
        return formatDotnetDate(date, zoneMinutes, "yyyy-MM-dd'T'HH:mm:ss.fffffffzzz");
    }
    if (format === 'rfc1123') {
        // UTC: "Wed, 17 Jan 2024 22:59:55 GMT"; local, as Visual Studio writes it: the offset's hours instead of GMT
        return formatDotnetDate(date, zoneMinutes, 'ddd, dd MMM yyyy HH:mm:ss ') + (local ? zoneText(zoneMinutes, false) : 'GMT');
    }
    return formatDotnetDate(date, zoneMinutes, format);
}

/**
 * A date in .NET's custom format (yyyy, MM, dd, HH, hh, mm, ss, f…, tt, zzz, 'literal' and \x), at `zoneMinutes` (as
 * Date.getTimezoneOffset: minutes behind UTC)
 */
export function formatDotnetDate(date: Date, zoneMinutes: number, format: string): string {
    const shifted = new Date(date.getTime() - zoneMinutes * 60_000);
    const year = shifted.getUTCFullYear();
    const month = shifted.getUTCMonth();
    const day = shifted.getUTCDate();
    const hours = shifted.getUTCHours();
    const fields: Array<[RegExp, (token: string) => string]> = [
        [/^yyyy+/, token => pad(year, token.length)],
        [/^yy/, () => pad(year % 100, 2)],
        [/^y/, () => String(year % 100)],
        [/^MMMM+/, () => MONTHS[month]],
        [/^MMM/, () => MONTHS[month].slice(0, 3)],
        [/^MM/, () => pad(month + 1, 2)],
        [/^M/, () => String(month + 1)],
        [/^dddd+/, () => DAYS[shifted.getUTCDay()]],
        [/^ddd/, () => DAYS[shifted.getUTCDay()].slice(0, 3)],
        [/^dd/, () => pad(day, 2)],
        [/^d/, () => String(day)],
        [/^HH+/, () => pad(hours, 2)],
        [/^H/, () => String(hours)],
        [/^hh+/, () => pad(hours % 12 || 12, 2)],
        [/^h/, () => String(hours % 12 || 12)],
        [/^mm+/, () => pad(shifted.getUTCMinutes(), 2)],
        [/^m/, () => String(shifted.getUTCMinutes())],
        [/^ss+/, () => pad(shifted.getUTCSeconds(), 2)],
        [/^s/, () => String(shifted.getUTCSeconds())],
        [/^[fF]{1,7}/, token => pad(shifted.getUTCMilliseconds(), 3).padEnd(7, '0').slice(0, token.length)],
        [/^tt/, () => (hours < 12 ? 'AM' : 'PM')],
        [/^t/, () => (hours < 12 ? 'A' : 'P')],
        [/^zzz+/, () => zoneText(zoneMinutes, true)],
        [/^zz/, () => zoneText(zoneMinutes, false)],
        [/^z/, () => zoneText(zoneMinutes, false, 1)],
        [/^K/, () => (zoneMinutes === 0 ? 'Z' : zoneText(zoneMinutes, true))],
        [/^'[^']*'?/, token => token.replace(/'/g, '')],
        [/^"[^"]*"?/, token => token.replace(/"/g, '')],
        [/^\\./, token => token.slice(1)],
    ];
    let result = '';
    for (let rest = format; rest;) {
        const field = fields.map(([pattern, write]) => ({ match: pattern.exec(rest), write })).find(found => found.match);
        if (field?.match) {
            result += field.write(field.match[0]);
            rest = rest.slice(field.match[0].length);
        } else {
            result += rest[0];
            rest = rest.slice(1);
        }
    }
    return result;
}
