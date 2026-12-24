type Env = Record<string, string | undefined>;

/**
 * Azure Resource Manager. `SHINOBI_AZURE_ARM_URL` points it elsewhere: only the end-to-end checks set it, at their local
 * stand-in for ARM and Kudu (check-publish.mjs)
 */
export function armUrl(env: Env = process.env): string {
    return (env.SHINOBI_AZURE_ARM_URL || 'https://management.azure.com').replace(/\/+$/, '');
}

/** The app's Kudu (SCM) site; `SHINOBI_AZURE_KUDU_URL` (`{host}` is the scm host) only for the end-to-end checks' stand-in */
export function kuduUrl(scmHost: string, env: Env = process.env): string {
    const override = env.SHINOBI_AZURE_KUDU_URL;
    return override ? override.replace('{host}', scmHost).replace(/\/+$/, '') : `https://${scmHost}`;
}
