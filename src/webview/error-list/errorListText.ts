import type { ErrorListRow } from '../../types/errorList';
import { t } from '../shared/i18n';

const oneLine = (text: string) => text.replace(/[\r\n\t]+/g, ' ');

const severityWord = (severity: ErrorListRow['severity']) =>
    severity === 'error' ? t('Error') : severity === 'warning' ? t('Warning') : t('Message');

/**
 * Rows as Visual Studio's Error List copies them (Copy, Ctrl+C): a line with the column names, then one line per row, the columns
 * separated by tabs (pasted into a spreadsheet, each lands in its own cell). The file with its full path, as Visual Studio copies it.
 */
export function rowsAsText(rows: readonly ErrorListRow[]): string {
    const header = [t('Severity'), t('Code'), t('Description'), t('Project'), t('File'), t('Line')];
    const lines = rows.map(row => [severityWord(row.severity), row.code ?? '', oneLine(row.message), row.project, row.filePath, String(row.line)]);
    return [header, ...lines].map(cells => cells.join('\t')).join('\n');
}

/** A piece of a description: text, or a link */
export type MessagePart = string | { readonly url: string };

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;

/** Where a URL found in text ends: without the punctuation after it, and without a closing parenthesis it doesn't open */
function trimUrl(url: string): string {
    let end = url.length;
    for (; ;) {
        const last = url[end - 1];
        if (/[.,;:!?'\]}]/.test(last)) {
            end--;
        } else if (last === ')' && (url.slice(0, end).match(/\(/g)?.length ?? 0) < (url.slice(0, end).match(/\)/g)?.length ?? 0)) {
            end--;
        } else {
            return url.slice(0, end);
        }
    }
}

/** The description split into text and its http(s) URLs, which the Error List shows as links */
export function messageParts(text: string): MessagePart[] {
    const parts: MessagePart[] = [];
    let at = 0;
    for (const match of text.matchAll(URL_PATTERN)) {
        const url = trimUrl(match[0]);
        if (url.length <= 'https://'.length) {
            continue;
        }
        const start = match.index ?? 0;
        if (start > at) {
            parts.push(text.slice(at, start));
        }
        parts.push({ url });
        at = start + url.length;
    }
    if (at < text.length) {
        parts.push(text.slice(at));
    }
    return parts;
}
