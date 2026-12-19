// REST Client (humao.rest-client) next to our .http client: both register the http language and both put their links above each
// request. Said once per window (when our client loads), until Don't Show Again, like the ReSharper warning.
import { t } from '../../core/i18n';

export const REST_CLIENT = 'humao.rest-client';

export interface RestClientHintDeps {
    installed(id: string): boolean;
    dismissed(): boolean;
    dismiss(): Promise<void>;
    show(message: string, ...buttons: string[]): Promise<string | undefined>;
    /** Opens the extension's page in the Extensions view */
    openExtension(id: string): Promise<void>;
}

export async function showRestClientHint(deps: RestClientHintDeps): Promise<void> {
    if (!deps.installed(REST_CLIENT) || deps.dismissed()) {
        return;
    }
    const show = t('Show REST Client');
    const dismiss = t("Don't Show Again");
    const choice = await deps.show(
        t('The REST Client extension is installed too: both send the requests of .http files, so each request has two links. This extension\'s client reads Visual Studio\'s .http format; REST Client can be turned off for this workspace (Disable (Workspace) on its page).'),
        show,
        dismiss);
    if (choice === show) {
        await deps.openExtension(REST_CLIENT);
    } else if (choice === dismiss) {
        await deps.dismiss();
    }
}
