import { beforeEach, describe, expect, it, vi } from "vitest";
import { AzureError, AzureHttp } from '../../../../../services/build/publish/azureArm';
import { deployZip, zipDeployRequest } from '../../../../../services/build/publish/kuduDeploy';

type Answer = { status: number; body?: unknown; location?: string };

/** Kudu stand-in: one answer per request in order, records the requests */
function fakeKudu(answers: Answer[]) {
    const requests: { url: string; method?: string; headers: Record<string, string>; body?: Uint8Array }[] = [];
    const http: AzureHttp = async (url, init) => {
        requests.push({ url, ...init });
        const answer = answers.shift() ?? { status: 500, body: 'no more answers' };
        return {
            status: answer.status,
            headers: { get: (name: string) => name.toLowerCase() === 'location' ? answer.location ?? null : null },
            text: async () => typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? ''),
        };
    };
    return { http, requests };
}

const zip = Buffer.from('PK zip');
const sleep = vi.fn(async () => undefined);

describe('Kudu zip deploy', () => {
    beforeEach(() => { sleep.mockClear(); });

    it('builds the request: POST the zip to /api/zipdeploy?isAsync=true with the bearer token', () => {
        expect(zipDeployRequest('https://shop.scm.azurewebsites.net', 'TOKEN', zip)).toEqual({
            url: 'https://shop.scm.azurewebsites.net/api/zipdeploy?isAsync=true',
            init: { method: 'POST', headers: { Authorization: 'Bearer TOKEN', 'Content-Type': 'application/zip' }, body: zip },
        });
    });

    it('uploads, then follows the deployment until Kudu says it succeeded', async () => {
        const { http, requests } = fakeKudu([
            { status: 202, location: 'https://shop.scm.azurewebsites.net/api/deployments/latest?deployer=Push-Deployer' },
            { status: 202, body: { complete: false, status: 1, progress: 'Extracting' } },
            { status: 200, body: { complete: true, status: 4, status_text: '' } },
        ]);
        const progress: string[] = [];
        await deployZip({ http, token: 'TOKEN', kudu: 'https://shop.scm.azurewebsites.net', zip, sleep, onProgress: text => progress.push(text) });
        expect(requests.map(request => `${request.method ?? 'GET'} ${request.url}`)).toEqual([
            'POST https://shop.scm.azurewebsites.net/api/zipdeploy?isAsync=true',
            'GET https://shop.scm.azurewebsites.net/api/deployments/latest?deployer=Push-Deployer',
            'GET https://shop.scm.azurewebsites.net/api/deployments/latest?deployer=Push-Deployer',
        ]);
        expect(requests[1].headers).toEqual({ Authorization: 'Bearer TOKEN', Accept: 'application/json' });
        expect(progress).toEqual(['Extracting']);
        expect(sleep).toHaveBeenCalledTimes(2);
    });

    it('asks /api/deployments/latest when Kudu names no Location', async () => {
        const { http, requests } = fakeKudu([{ status: 202 }, { status: 200, body: { complete: true, status: 4 } }]);
        await deployZip({ http, token: 'T', kudu: 'http://127.0.0.1:5000/kudu/shop', zip, sleep });
        expect(requests[1].url).toBe('http://127.0.0.1:5000/kudu/shop/api/deployments/latest');
    });

    it('is done when Kudu deployed at once (200)', async () => {
        const { http, requests } = fakeKudu([{ status: 200 }]);
        await deployZip({ http, token: 'T', kudu: 'https://k', zip, sleep });
        expect(requests).toHaveLength(1);
    });

    it('reports a failed deployment with Kudu\'s reason and log', async () => {
        const { http } = fakeKudu([{ status: 202 }, { status: 200, body: { complete: true, status: 3, status_text: 'Deployment failed: disk full', log_url: 'https://k/api/deployments/1/log' } }]);
        await expect(deployZip({ http, token: 'T', kudu: 'https://k', zip, sleep })).rejects.toEqual(new AzureError('Deployment failed: disk full (https://k/api/deployments/1/log)', 200));
    });

    it('reports a refused upload with its status (401, 403: the account may not deploy)', async () => {
        const { http } = fakeKudu([{ status: 403, body: 'Forbidden' }]);
        await expect(deployZip({ http, token: 'T', kudu: 'https://k', zip, sleep })).rejects.toMatchObject({ status: 403, message: 'Forbidden' });
    });

    it('gives up after the time limit', async () => {
        let time = 0;
        const { http } = fakeKudu([{ status: 202 }, ...Array.from({ length: 50 }, () => ({ status: 202, body: { complete: false } }))]);
        await expect(deployZip({ http, token: 'T', kudu: 'https://k', zip, sleep: async () => { time += 60_000; }, now: () => time, timeoutMs: 10 * 60_000 }))
            .rejects.toMatchObject({ status: 408 });
    });
});
