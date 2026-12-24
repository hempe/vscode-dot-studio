/** VS Code's proxy settings that matter to `dotnet` (`http.proxy`, `http.noProxy`, `http.proxySupport`) */
export interface ProxySettings {
    readonly proxy?: string;
    readonly noProxy?: readonly string[];
    readonly support?: string;
}

const PROXY_VARIABLES = ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy'];

/**
 * The environment for a `dotnet` the NuGet manager runs, with the proxy VS Code uses (#186). VS Code sends the extension's own
 * requests (Browse, Installed, Updates) through `http.proxy`, but a child process only sees the environment: without this a restore
 * after Install tried the feed directly while Browse had worked. The setting wins over proxy variables of the environment, as it does
 * for VS Code's requests; `http.proxySupport: off` leaves the environment alone. A copy; `env` is not changed.
 */
export function dotnetProxyEnvironment(env: NodeJS.ProcessEnv, settings: ProxySettings): NodeJS.ProcessEnv {
    const proxy = settings.proxy?.trim();
    if (!proxy || settings.support === 'off') {
        return env;
    }
    const result: NodeJS.ProcessEnv = { ...env };
    for (const name of PROXY_VARIABLES) {
        result[name] = proxy;
    }
    const noProxy = (settings.noProxy ?? []).map(host => host.trim()).filter(Boolean);
    if (noProxy.length > 0) {
        result.NO_PROXY = result.no_proxy = noProxy.join(',');
    }
    return result;
}
