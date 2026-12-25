vi.mock('vscode', () => ({ workspace: { workspaceFolders: [] }, window: {}, commands: {}, env: {} }));
vi.mock('../../../../services/nuget/feedAuth', () => ({ reportRejectedCredentials: vi.fn(), reportRejectedInOutput: vi.fn() }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { waitFor } from '@testing-library/react';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { invalidateNuGetCaches } from '../../../../services/nuget/nugetCaches';
import { setExtensionStoragePath } from '../../../../core/extensionStorage';
import { NuGetCredentialManager } from '../../../../services/nuget/nugetCredentialManager';

const service = NuGetV3Service as any;

describe('the request cache of the NuGet V3 client', () => {
    let dir: string;
    beforeEach(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuget-cache-'));
        service.persistentCache = null;
        service.requestCache.clear();
        service.initializeCache(dir);
    });
    afterEach(() => {
        vi.restoreAllMocks();
        service.persistentCache = null;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('a background refresh replaces the entry of a private feed, which is keyed with its token', async () => {
        const http = vi.spyOn(service, '_makeHttpRequestWithETag').mockResolvedValueOnce({ body: 'old', statusCode: 200 });
        expect((await service.makeRequest('https://feed/x', 'token')).body).toBe('old');

        vi.spyOn(service, '_makeHttpRequest').mockResolvedValue({ body: 'new', statusCode: 200 });
        service.requestCache.clear();
        await (service.refreshQueue as any).refreshFunction('https://feed/x', 'token');
        service.requestCache.clear();

        expect((await service.makeRequest('https://feed/x', 'token')).body).toBe('new');
        expect(http).toHaveBeenCalledTimes(1);
    });

    it('a background refresh that gets an error answer keeps the good entry', async () => {
        vi.spyOn(service, '_makeHttpRequestWithETag').mockResolvedValueOnce({ body: 'good', statusCode: 200 });
        await service.makeRequest('https://feed/x', 'token');

        vi.spyOn(service, '_makeHttpRequest').mockResolvedValue({ body: 'unauthorized', statusCode: 401 });
        service.requestCache.clear();
        await (service.refreshQueue as any).refreshFunction('https://feed/x', 'token');
        service.requestCache.clear();

        expect((await service.makeRequest('https://feed/x', 'token')).body).toBe('good');
    });

    it('an answer on its way when the caches are cleared (Refresh) is not kept', async () => {
        let answer: (value: unknown) => void = () => { };
        const http = vi.spyOn(service, '_makeHttpRequestWithETag')
            .mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }))
            .mockResolvedValue({ body: 'fresh', statusCode: 200 });
        const inFlight = service.makeRequest('https://feed/y');
        await waitFor(() => expect(http).toHaveBeenCalled());

        await invalidateNuGetCaches();
        answer({ body: 'from before the refresh', statusCode: 200 });
        expect((await inFlight).body).toBe('from before the refresh');

        expect((await service.makeRequest('https://feed/y')).body).toBe('fresh');
        expect(http).toHaveBeenCalledTimes(2);
    });

    it('callers that ask for the same URL within moments share one request, also while the disk cache is still being read', async () => {
        const http = vi.spyOn(service, '_makeHttpRequestWithETag').mockResolvedValue({ body: 'one', statusCode: 200 });

        const answers = await Promise.all([service.makeRequest('https://feed/z', 't'), service.makeRequest('https://feed/z', 't'), service.makeRequest('https://feed/z', 't')]);

        expect(answers.map(answer => answer.body)).toEqual(['one', 'one', 'one']);
        expect(http).toHaveBeenCalledTimes(1);
    });

    it('a failed shared request is not remembered', async () => {
        const http = vi.spyOn(service, '_makeHttpRequestWithETag').mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ body: 'back', statusCode: 200 });
        await expect(service.makeRequest('https://feed/w')).rejects.toThrow('offline');
        expect((await service.makeRequest('https://feed/w')).body).toBe('back');
        expect(http).toHaveBeenCalledTimes(2);
    });

    it('a server error (5xx) is answered but not remembered; a 404 is remembered (the feed does not have the package)', async () => {
        const http = vi.spyOn(service, '_makeHttpRequestWithETag')
            .mockResolvedValueOnce({ body: 'busy', statusCode: 503 })
            .mockResolvedValueOnce({ body: 'missing', statusCode: 404 })
            .mockResolvedValue({ body: 'unexpected', statusCode: 200 });
        expect((await service.makeRequest('https://feed/v')).statusCode).toBe(503);
        expect((await service.makeRequest('https://feed/v')).statusCode).toBe(404);
        expect((await service.makeRequest('https://feed/v')).statusCode).toBe(404);
        expect(http).toHaveBeenCalledTimes(2);
    });

    it.each([401, 403])('a rejected token (%i) is reported and not remembered, so a new token is tried at once', async status => {
        const { reportRejectedCredentials } = await vi.importMock<any>('../../../../services/nuget/feedAuth');
        reportRejectedCredentials.mockClear();
        const http = vi.spyOn(service, '_makeHttpRequestWithETag')
            .mockResolvedValueOnce({ body: '', statusCode: status })
            .mockResolvedValue({ body: 'ok', statusCode: 200 });
        expect((await service.makeRequest('https://feed/private', 'old')).statusCode).toBe(status);
        expect(reportRejectedCredentials).toHaveBeenCalledWith('https://feed/private', status);
        expect((await service.makeRequest('https://feed/private', 'old')).body).toBe('ok');
        expect(http).toHaveBeenCalledTimes(2);
    });

    it('a 401 is tried once more with what the credential plugins give; only a second rejection is reported', async () => {
        const { reportRejectedCredentials } = await vi.importMock('../../../../services/nuget/feedAuth');
        reportRejectedCredentials.mockClear();
        const ask = vi.spyOn(NuGetCredentialManager, 'tokenAfterRejection').mockResolvedValueOnce('from-plugin').mockResolvedValueOnce('rejected-too');
        const http = vi.spyOn(service, '_makeHttpRequestWithETag').mockImplementation(async (...args: unknown[]) =>
            args[1] === 'from-plugin' ? { body: 'ok', statusCode: 200 } : { body: '', statusCode: 401 });
        expect((await service.makeRequest('https://feed/signed', undefined)).body).toBe('ok');
        expect(ask).toHaveBeenCalledWith('https://feed/signed', undefined);
        expect(http.mock.calls.map(call => call[1])).toEqual([undefined, 'from-plugin']);
        expect(reportRejectedCredentials).not.toHaveBeenCalled();

        expect((await service.makeRequest('https://feed/other', undefined)).statusCode).toBe(401);
        expect(reportRejectedCredentials).toHaveBeenCalledWith('https://feed/other', 401);
    });

    it('a disk entry older than five minutes answers at once and is refreshed in the background', async () => {
        vi.spyOn(service, '_makeHttpRequestWithETag').mockResolvedValueOnce({ body: 'stored', statusCode: 200 });
        await service.makeRequest('https://feed/s');
        service.requestCache.clear();
        const enqueue = vi.spyOn(service.refreshQueue, 'enqueue').mockImplementation(() => undefined);
        const now = Date.now();
        vi.spyOn(Date, 'now').mockReturnValue(now + 6 * 60 * 1000);

        expect((await service.makeRequest('https://feed/s')).body).toBe('stored');
        expect(enqueue).toHaveBeenCalledWith('https://feed/s', undefined);
    });

    it('a disk entry younger than five minutes answers without asking the feed', async () => {
        const http = vi.spyOn(service, '_makeHttpRequestWithETag').mockResolvedValueOnce({ body: 'stored', statusCode: 200 });
        await service.makeRequest('https://feed/f');
        service.requestCache.clear();
        const enqueue = vi.spyOn(service.refreshQueue, 'enqueue');

        expect((await service.makeRequest('https://feed/f')).body).toBe('stored');
        expect(http).toHaveBeenCalledTimes(1);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it('a service index that is not there (not 200) is an error and is asked again next time', async () => {
        const http = vi.spyOn(service, '_makeHttpRequestWithETag')
            .mockResolvedValueOnce({ body: '', statusCode: 503 })
            .mockResolvedValue({ body: '{"resources":[]}', statusCode: 200 });
        await expect(service.fetchServiceIndex('https://feed/index.json')).rejects.toThrow('Failed to fetch service index, status code: 503');
        expect(await service.fetchServiceIndex('https://feed/index.json')).toEqual({ resources: [] });
        expect(await service.fetchServiceIndex('https://feed/index.json')).toEqual({ resources: [] });
        expect(http).toHaveBeenCalledTimes(2);
        service.serviceIndexCache.clear();
    });

    it('a service index asked for with a token is not shared with one asked for without (finding 19)', async () => {
        const http = vi.spyOn(service, '_makeHttpRequestWithETag').mockImplementation(async (_url: any, token: any) =>
            token ? { body: '{"resources":[{"@id":"private"}]}', statusCode: 200 } : { body: '', statusCode: 401 });
        const anonymous = service.fetchServiceIndex('https://feed/index.json');
        const withToken = service.fetchServiceIndex('https://feed/index.json', 'token');
        await expect(anonymous).rejects.toThrow('status code: 401');
        expect(await withToken).toEqual({ resources: [{ '@id': 'private' }] });
        expect(http).toHaveBeenCalledTimes(2);
        service.serviceIndexCache.clear();
    });
});

// Issue #34 (the same kind of path): without the extension's storage folder the cache went to a fixed folder in the shared temp
// folder, which another user could create first
describe('the request cache without the extension storage folder', () => {
    afterEach(() => { service.persistentCache = null; });

    it('is in the private temp folder of this user', () => {
        service.persistentCache = null;
        service.initializeCache();
        const root = path.join(os.tmpdir(), `shinobi-dotnet-${os.userInfo().username}`);
        expect(service.persistentCache.cacheDir).toBe(path.join(root, 'cache', 'nuget-requests'));
    });
});

// The NuGet client loads with the first feature that needs it (src/features/loaders.ts): the storage folder activate() set is where it goes then
describe('the request cache in the extension storage folder', () => {
    afterEach(() => { service.persistentCache = null; setExtensionStoragePath(undefined); });

    it('is in the folder activate() set, without being told', () => {
        service.persistentCache = null;
        setExtensionStoragePath('/storage');
        service.initializeCache();
        expect(service.persistentCache.cacheDir).toBe(path.join('/storage', 'nuget-requests'));
    });
});
