import { t } from '../../../core/i18n';
import { AzureError, azureErrorMessage, AzureHttp } from './azureArm';

/** Kudu's deployment states */
const KUDU_FAILED = 3;
const KUDU_SUCCESS = 4;

/** The upload: Kudu's zip deploy, asynchronous (answers 202 with the deployment's URL to follow) */
export function zipDeployRequest(kudu: string, token: string, zip: Uint8Array) {
    return {
        url: `${kudu}/api/zipdeploy?isAsync=true`,
        init: { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/zip' }, body: zip },
    };
}

export interface DeployOptions {
    readonly http: AzureHttp;
    readonly token: string;
    /** Kudu's base URL, `https://shop.scm.azurewebsites.net` */
    readonly kudu: string;
    readonly zip: Uint8Array;
    readonly onProgress?: (text: string) => void;
    readonly sleep?: (ms: number) => Promise<void>;
    readonly now?: () => number;
    /** How long the deployment may take after the upload; 30 minutes by default */
    readonly timeoutMs?: number;
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

const parse = (body: string): any => {
    try {
        return JSON.parse(body);
    } catch {
        return undefined;
    }
};

/**
 * Zip deploy to App Service's Kudu with a Microsoft Entra token: uploads the zip, then follows the deployment (202 while it
 * runs, 200 with `complete` and `status` when done). Throws AzureError with Kudu's reason when it fails.
 */
export async function deployZip(options: DeployOptions): Promise<void> {
    const { http, token, kudu, zip, onProgress, sleep = wait, now = Date.now, timeoutMs = 30 * 60_000 } = options;
    const request = zipDeployRequest(kudu, token, zip);
    const upload = await http(request.url, request.init);
    if (upload.status === 200) {
        return;
    }
    if (upload.status !== 202) {
        throw new AzureError(azureErrorMessage(await upload.text(), upload.status), upload.status);
    }
    const location = upload.headers.get('location') || `${kudu}/api/deployments/latest`;
    const deadline = now() + timeoutMs;
    let lastProgress = '';
    while (now() < deadline) {
        await sleep(2000);
        const response = await http(location, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
        const body = await response.text();
        if (response.status !== 200 && response.status !== 202) {
            throw new AzureError(azureErrorMessage(body, response.status), response.status);
        }
        const deployment = parse(body);
        const progress = typeof deployment?.progress === 'string' ? deployment.progress.trim() : '';
        if (progress && progress !== lastProgress) {
            lastProgress = progress;
            onProgress?.(progress);
        }
        if (response.status === 200 && (deployment?.complete !== false)) {
            if (deployment?.status === KUDU_FAILED || (deployment?.status !== undefined && deployment.status !== KUDU_SUCCESS && deployment.complete)) {
                const reason = deployment.status_text || t('The deployment failed.');
                throw new AzureError(deployment.log_url ? `${reason} (${deployment.log_url})` : reason, response.status);
            }
            return;
        }
    }
    throw new AzureError(t('The deployment did not finish in {0} minutes; see {1}', Math.round(timeoutMs / 60_000), location), 408);
}
