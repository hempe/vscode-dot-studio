// The empty Solution Explorer links to VS Code's walkthrough of the extension (package.json `contributes.walkthroughs`)
import { act, fireEvent, render, screen } from '@testing-library/react';

const posted: any[] = [];
(global as any).acquireVsCodeApi = () => ({ postMessage: (message: any) => posted.push(message) });

import { App } from '../../../../webview/solution-view/App';

const post = (data: any) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
const walkthroughRequests = () => posted.filter(message => message.type === 'openGettingStarted').length;

describe('Solution Explorer: Getting started link', () => {
    beforeEach(() => { posted.length = 0; });

    it('a folder without a solution offers the walkthrough under its buttons', () => {
        render(<App />);
        post({ type: 'solutionData', payload: { projects: [] } });

        expect(screen.getByText('No solution in this folder')).toBeTruthy();
        fireEvent.click(screen.getByText('Getting started'));
        expect(walkthroughRequests()).toBe(1);
    });

    it('"No solution found" offers it too', () => {
        render(<App />);
        post({ type: 'hideLoading' });

        expect(document.body.textContent).toContain('No solution found');
        fireEvent.click(screen.getByText('Getting started'));
        expect(walkthroughRequests()).toBe(1);
    });

    it('"No solution found" is a status, not an alert, and the link is outside the live region', () => {
        render(<App />);
        post({ type: 'hideLoading' });

        // A screen reader reads a live region's whole content again when it changes, and an alert interrupts: a link inside one is
        // read as part of the announcement. The message alone is a polite status; the link is a normal link next to it.
        expect(screen.queryByRole('alert')).toBeNull();
        const status = screen.getByRole('status');
        expect(status.textContent).toBe('No solution found');
        const link = screen.getByRole('link', { name: 'Getting started' });
        expect(status.contains(link)).toBe(false);
    });

    it('a failed load shows its reason without the link', () => {
        render(<App />);
        post({ type: 'error', payload: { message: 'Failed to load solution data' } });

        expect(screen.queryByText('Getting started')).toBeNull();
    });
});
