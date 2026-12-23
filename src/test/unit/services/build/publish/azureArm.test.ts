import { AzureClient, AzureError, getSite, listSubscriptions, listWebApps, parseSite, parseWebApps } from '../../../../../services/build/publish/azureArm';
import { armUrl, kuduUrl } from '../../../../../services/build/publish/azureEndpoints';

const SUB = '6f1c2d3e-0000-4000-8000-00000000aaaa';
const site = (name: string, kind: string, group = 'shop-rg', extra: Record<string, unknown> = {}) => ({
    id: `/subscriptions/${SUB}/resourceGroups/${group}/providers/Microsoft.Web/sites/${name}`,
    name, kind, location: 'West Europe', type: 'Microsoft.Web/sites',
    properties: {
        resourceGroup: group, defaultHostName: `${name}.azurewebsites.net`, state: 'Running',
        hostNameSslStates: [{ name: `${name}.azurewebsites.net`, hostType: 'Standard' }, { name: `${name}.scm.azurewebsites.net`, hostType: 'Repository' }],
        ...extra,
    },
});

/** An ARM stand-in: answers by URL, records the requests */
function fakeArm(answers: Record<string, { status?: number; body: unknown }>) {
    const requests: { url: string; headers: Record<string, string> }[] = [];
    const client: AzureClient = {
        arm: 'https://arm.test',
        token: 'TOKEN',
        http: async (url, init) => {
            requests.push({ url, headers: init.headers });
            const answer = answers[url];
            const status = answer?.status ?? (answer ? 200 : 404);
            const body = answer ? JSON.stringify(answer.body) : JSON.stringify({ error: { code: 'NotFound', message: `no ${url}` } });
            return { status, headers: { get: () => null }, text: async () => body };
        },
    };
    return { client, requests };
}

describe('Azure Resource Manager', () => {
    it('lists the enabled subscriptions by name, all pages, with the bearer token', async () => {
        const { client, requests } = fakeArm({
            'https://arm.test/subscriptions?api-version=2022-12-01': {
                body: {
                    value: [
                        { subscriptionId: 'b', displayName: 'Production', state: 'Enabled', tenantId: 't' },
                        { subscriptionId: 'x', displayName: 'Old', state: 'Disabled', tenantId: 't' },
                    ],
                    nextLink: 'https://arm.test/subscriptions?page=2',
                },
            },
            'https://arm.test/subscriptions?page=2': { body: { value: [{ subscriptionId: 'a', displayName: 'Development', state: 'Enabled', tenantId: 't' }] } },
        });
        expect(await listSubscriptions(client)).toEqual([
            { id: 'a', name: 'Development', tenantId: 't' },
            { id: 'b', name: 'Production', tenantId: 't' },
        ]);
        expect(requests[0].headers).toMatchObject({ Authorization: 'Bearer TOKEN' });
    });

    it('lists the web apps of a subscription: Windows and Linux, not Functions, container apps or slots', () => {
        const apps = parseWebApps([
            site('shop', 'app,linux'),
            site('legacy', 'app', 'old-rg'),
            site('reserved', 'app', 'old-rg', { reserved: true }),
            site('func', 'functionapp,linux'),
            site('logic', 'functionapp,workflowapp'),
            site('box', 'app,linux,container'),
            { ...site('shop', 'app,linux'), id: `/subscriptions/${SUB}/resourceGroups/shop-rg/providers/Microsoft.Web/sites/shop/slots/staging`, name: 'shop/staging' },
        ]);
        expect(apps).toEqual([
            { id: site('legacy', 'app', 'old-rg').id, name: 'legacy', subscriptionId: SUB, resourceGroup: 'old-rg', linux: false, defaultHostName: 'legacy.azurewebsites.net', scmHost: 'legacy.scm.azurewebsites.net', location: 'West Europe' },
            { id: site('reserved', 'app', 'old-rg').id, name: 'reserved', subscriptionId: SUB, resourceGroup: 'old-rg', linux: true, defaultHostName: 'reserved.azurewebsites.net', scmHost: 'reserved.scm.azurewebsites.net', location: 'West Europe' },
            { id: site('shop', 'app,linux').id, name: 'shop', subscriptionId: SUB, resourceGroup: 'shop-rg', linux: true, defaultHostName: 'shop.azurewebsites.net', scmHost: 'shop.scm.azurewebsites.net', location: 'West Europe' },
        ]);
    });

    it('asks ARM for the apps of the subscription', async () => {
        const { client, requests } = fakeArm({
            [`https://arm.test/subscriptions/${SUB}/providers/Microsoft.Web/sites?api-version=2023-12-01`]: { body: { value: [site('shop', 'app,linux')] } },
        });
        expect((await listWebApps(client, SUB)).map(app => app.name)).toEqual(['shop']);
        expect(requests).toHaveLength(1);
    });

    it('reads Kudu\'s host and the site\'s host of an app or slot (an App Service Environment has its own)', async () => {
        const ase = site('internal', 'app', 'rg', {
            defaultHostName: 'internal.ase1.appserviceenvironment.net',
            hostNameSslStates: [{ name: 'internal.ase1.appserviceenvironment.net', hostType: 'Standard' }, { name: 'internal.scm.ase1.appserviceenvironment.net', hostType: 'Repository' }],
        });
        expect(parseSite(ase)).toEqual({ name: 'internal', linux: false, defaultHostName: 'internal.ase1.appserviceenvironment.net', scmHost: 'internal.scm.ase1.appserviceenvironment.net' });
        const { client } = fakeArm({ [`https://arm.test${ase.id}?api-version=2023-12-01`]: { body: ase } });
        expect((await getSite(client, ase.id)).scmHost).toBe('internal.scm.ase1.appserviceenvironment.net');
    });

    it('turns ARM\'s errors into messages with the status', async () => {
        const { client } = fakeArm({
            'https://arm.test/subscriptions?api-version=2022-12-01': { status: 401, body: { error: { code: 'InvalidAuthenticationTokenTenant', message: 'The access token is from the wrong issuer.' } } },
        });
        await expect(listSubscriptions(client)).rejects.toEqual(new AzureError('The access token is from the wrong issuer.', 401));
        await expect(getSite(client, '/subscriptions/s/resourceGroups/g/providers/Microsoft.Web/sites/gone')).rejects.toMatchObject({ status: 404 });
    });

    it('uses Azure\'s public endpoints unless the end-to-end checks point them at their stand-in', () => {
        expect(armUrl({})).toBe('https://management.azure.com');
        expect(armUrl({ SHINOBI_AZURE_ARM_URL: 'http://127.0.0.1:5000/arm/' })).toBe('http://127.0.0.1:5000/arm');
        expect(kuduUrl('shop.scm.azurewebsites.net', {})).toBe('https://shop.scm.azurewebsites.net');
        expect(kuduUrl('shop.scm.azurewebsites.net', { SHINOBI_AZURE_KUDU_URL: 'http://127.0.0.1:5000/kudu/{host}' })).toBe('http://127.0.0.1:5000/kudu/shop.scm.azurewebsites.net');
    });
});
