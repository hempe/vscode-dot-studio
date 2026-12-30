// The Reverse Engineer wizard and ReverseEngineerPanel: what the page sends passes the panel's contract, what the panel sends is taken by the page
import { act, render } from '@testing-library/react';
import { App } from '../../../../webview/ef-reverse-engineer/App';
import { ReverseEngineerInit, ReverseEngineerMessage, reverseEngineerRequests } from '../../../../types/reverseEngineer';
import { defaultOptions } from '../../../../types/efptConfig';
import { pageContract, requestContract } from '../../helpers/contractTest';

const options = defaultOptions('Shop', 'ShopContext');
const init: ReverseEngineerInit = {
    projectName: 'Shop', configFile: '/repo/Shop/efpt.config.json', existing: false, provider: 'sqlite',
    connectionString: 'Data Source=shop.db', options, selection: [],
};
const orders = { name: 'Orders', type: 'table' } as const;

describe('the contract with ReverseEngineerPanel', () => {
    requestContract(reverseEngineerRequests, {
        ready: { type: 'ready' },
        browse: { type: 'browse' },
        connect: { type: 'connect', provider: 'sqlite', connectionString: 'Data Source=shop.db' },
        generate: { type: 'generate', provider: 'sqlserver', connectionString: 'Server=.;Database=Shop', objects: [orders], options },
        cancel: { type: 'cancel' },
    });
    pageContract<ReverseEngineerMessage>({
        init: { type: 'init', payload: init },
        browsed: { type: 'browsed', connectionString: 'Data Source=/repo/other.db' },
        objects: { type: 'objects', objects: [orders, { name: 'OrderTotals', type: 'view' }], contextName: 'ShopContext' },
        busy: { type: 'busy', busy: true },
        error: { type: 'error', message: 'The database could not be read.' },
    }, () => {
        render(<App api={{ postMessage: () => undefined }} />);
        act(() => { window.dispatchEvent(new MessageEvent('message', { data: { type: 'init', payload: init } })); });
    });
});
