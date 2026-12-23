import { t } from '../../../core/i18n';
import { AzureWebApp, parseResourceId } from './azureProfiles';

/** The part of a fetch Response the Azure calls read */
export interface AzureResponse {
    readonly status: number;
    readonly headers: { get(name: string): string | null };
    text(): Promise<string>;
}

/** fetch, or a stand-in in tests */
export type AzureHttp = (url: string, init: { method?: string; headers: Record<string, string>; body?: Uint8Array }) => Promise<AzureResponse>;

/** How to reach ARM: the base URL, an access token for it, and the HTTP function */
export interface AzureClient {
    readonly arm: string;
    readonly token: string;
    readonly http: AzureHttp;
}

export interface AzureSubscription {
    readonly id: string;
    readonly name: string;
    readonly tenantId?: string;
}

/** An Azure call that failed: Azure's message, and the HTTP status */
export class AzureError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
        this.name = 'AzureError';
    }
}

const SUBSCRIPTIONS_API = '2022-12-01';
const WEB_API = '2023-12-01';

/** Azure's error text (`{ error: { message } }`, or `Message`), else the body */
export function azureErrorMessage(body: string, status: number): string {
    try {
        const json = JSON.parse(body);
        const message = json?.error?.message ?? json?.Message ?? json?.message;
        if (typeof message === 'string' && message) {
            return message;
        }
    } catch {
        // not JSON
    }
    return body.trim().slice(0, 300) || t('Azure answered HTTP {0}.', status);
}

async function armGet(client: AzureClient, url: string): Promise<any> {
    const response = await client.http(url, { headers: { Authorization: `Bearer ${client.token}`, Accept: 'application/json' } });
    const body = await response.text();
    if (response.status < 200 || response.status >= 300) {
        throw new AzureError(azureErrorMessage(body, response.status), response.status);
    }
    return JSON.parse(body);
}

/** Every page of an ARM list (`value`, `nextLink`) */
async function armList(client: AzureClient, url: string): Promise<any[]> {
    const items: any[] = [];
    for (let next: string | undefined = url; next;) {
        const page: any = await armGet(client, next);
        items.push(...(Array.isArray(page?.value) ? page.value : []));
        next = typeof page?.nextLink === 'string' && page.nextLink ? page.nextLink : undefined;
    }
    return items;
}

export async function listSubscriptions(client: AzureClient): Promise<AzureSubscription[]> {
    const items = await armList(client, `${client.arm}/subscriptions?api-version=${SUBSCRIPTIONS_API}`);
    return items
        .filter(item => typeof item?.subscriptionId === 'string' && item.state !== 'Disabled' && item.state !== 'Deleted')
        .map(item => ({ id: item.subscriptionId, name: String(item.displayName ?? item.subscriptionId), tenantId: item.tenantId }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

const scmHostOf = (site: any): string | undefined =>
    (site?.properties?.hostNameSslStates ?? []).find((state: any) => state?.hostType === 'Repository')?.name;

const isLinux = (site: any) => /linux/i.test(String(site?.kind ?? '')) || site?.properties?.reserved === true;

/**
 * The web apps of an ARM list: Windows and Linux App Service apps. Function apps, Logic Apps and container apps are other
 * Visual Studio targets; slots are not apps of their own
 */
export function parseWebApps(sites: readonly any[]): AzureWebApp[] {
    return sites
        .filter(site => typeof site?.id === 'string' && !/functionapp|container|workflowapp/i.test(String(site.kind ?? '')))
        .flatMap(site => {
            const parsed = parseResourceId(site.id);
            if (!parsed || parsed.slot) {
                return [];
            }
            const app: AzureWebApp = {
                id: site.id,
                name: parsed.appName,
                subscriptionId: parsed.subscriptionId,
                resourceGroup: site.properties?.resourceGroup ?? parsed.resourceGroup,
                linux: isLinux(site),
                defaultHostName: site.properties?.defaultHostName ?? `${parsed.appName}.azurewebsites.net`,
                scmHost: scmHostOf(site),
                location: site.location,
            };
            return [app];
        })
        .sort((a, b) => a.resourceGroup.localeCompare(b.resourceGroup) || a.name.localeCompare(b.name));
}

export async function listWebApps(client: AzureClient, subscriptionId: string): Promise<AzureWebApp[]> {
    return parseWebApps(await armList(client, `${client.arm}/subscriptions/${encodeURIComponent(subscriptionId)}/providers/Microsoft.Web/sites?api-version=${WEB_API}`));
}

/** What the deploy needs of an app or slot: its hosts */
export interface AzureSite {
    readonly name: string;
    readonly linux: boolean;
    readonly defaultHostName?: string;
    readonly scmHost?: string;
}

export function parseSite(site: any): AzureSite {
    return { name: String(site?.name ?? ''), linux: isLinux(site), defaultHostName: site?.properties?.defaultHostName, scmHost: scmHostOf(site) };
}

export async function getSite(client: AzureClient, resourceId: string): Promise<AzureSite> {
    return parseSite(await armGet(client, `${client.arm}${resourceId}?api-version=${WEB_API}`));
}
