// A parsed request made ready to send (its {{variables}} resolved) and a response written as the text of the response tab.
import { t } from '../../core/i18n';
import type { HttpRequestBlock } from './httpFile';
import { ResolveContext, resolveText } from './resolve';
import { MAX_RESPONSE_BYTES, type HttpResponse, type OutgoingRequest } from './send';

export function buildRequest(block: HttpRequestBlock, ctx: ResolveContext): OutgoingRequest {
    return {
        method: block.method,
        url: resolveText(block.url, block.line, ctx).trim(),
        headers: block.headers.map(header => ({ name: header.name, value: resolveText(header.value, block.line, ctx) })),
        ...(block.body !== undefined ? { body: resolveText(block.body, block.line, ctx) } : {}),
    };
}

const contentType = (response: Pick<HttpResponse, 'headers'>) =>
    response.headers.find(header => header.name.toLowerCase() === 'content-type')?.value.toLowerCase() ?? '';

const isText = (type: string, body: Buffer) => type
    ? /^text\/|json|xml|javascript|html|x-www-form-urlencoded|charset=/.test(type)
    : !body.includes(0);

/** The body as text (JSON indented); a body that is not text as its size and type */
export function responseBodyText(response: Pick<HttpResponse, 'headers' | 'body'>): string {
    const type = contentType(response);
    if (!isText(type, response.body)) {
        return t('({0} bytes of {1})', response.body.length, type);
    }
    const text = response.body.toString('utf8');
    if (/json/.test(type)) {
        try {
            return JSON.stringify(JSON.parse(text), null, 2);
        } catch {
            return text;
        }
    }
    return text;
}

/** The response tab's text: what was sent and how long it took (comments), then the response as it came */
export function formatResponse(request: OutgoingRequest, response: HttpResponse): string {
    const body = response.body.length ? responseBodyText(response) : '';
    return [
        `# ${request.method} ${request.url}`,
        `# ${t('{0} ms, {1} bytes', response.elapsedMs, response.body.length)}`,
        ...(response.cut ? [`# ${t('Response larger than {0} MB, cut', MAX_RESPONSE_BYTES / (1024 * 1024))}`] : []),
        `HTTP/${response.httpVersion} ${response.status} ${response.statusText}`.trimEnd(),
        ...response.headers.map(header => `${header.name}: ${header.value}`),
        '',
        ...(body ? [body, ''] : []),
    ].join('\n');
}
