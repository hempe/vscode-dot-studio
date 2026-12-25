import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App, visibleRows } from '../../../../webview/error-list/App';
import { ErrorListMessage, ErrorListRequest, ErrorListRow } from '../../../../types/errorList';
import { errorListRequests } from '../../../../types/errorList';
import { pageContract, requestContract } from '../../helpers/contractTest';
import { rowsAsText } from '../../../../webview/error-list/errorListText';

const row = (severity: ErrorListRow['severity'], code: string, project: string, file: string, line: number, message = `${code} message`): ErrorListRow => ({
    id: `${file}:${line}:${code}`, severity, code, message, project, file, filePath: `/repo/${project}/${file}`, line, column: 1,
    ...(code.startsWith('CS') ? { codeUrl: `https://learn.microsoft.com/${code.toLowerCase()}` } : {}),
});

const rows = [
    row('error', 'CS0103', 'Api', 'Program.cs', 12, "The name 'foo' does not exist in the current context"),
    row('warning', 'CS0168', 'Shared', 'LaunchInfo.cs', 8),
    row('info', 'IDE0090', 'Api', 'Program.cs', 20, "'new' expression can be simplified"),
    row('warning', 'CA1822', 'Api', 'Values.cs', 3),
];
const allShown = { errors: true, warnings: true, infos: true };

function renderList(filter = allShown, list = rows) {
    const sent: ErrorListRequest[] = [];
    render(<App api={{ postMessage: message => sent.push(message) }} />);
    const receive = (message: ErrorListMessage) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });
    receive({ type: 'rows', rows: list, filter, summary: { errors: 1, warnings: 2, infos: 1 }, hasSolution: true });
    return { sent, receive };
}

const codes = () => screen.getAllByRole('row').slice(1).map(r => within(r).getAllByRole('cell')[1].textContent);

describe('Error List', () => {
    it('asks for rows and lists them with their columns', () => {
        const { sent } = renderList();
        expect(sent[0]).toEqual({ type: 'ready' });
        expect(codes()).toEqual(['CS0103', 'CS0168', 'IDE0090', 'CA1822']);
        const first = within(screen.getAllByRole('row')[1]).getAllByRole('cell').map(c => c.textContent);
        expect(first.slice(1)).toEqual(['CS0103', "The name 'foo' does not exist in the current context", 'Api', 'Program.cs', '12']);
        expect(screen.getByText('1 Error')).toBeInTheDocument();
        expect(screen.getByText('2 Warnings')).toBeInTheDocument();
    });

    it('sorts by a column, and the other way round on a second click', () => {
        renderList();
        fireEvent.click(screen.getByLabelText('Sort by Code'));
        expect(codes()).toEqual(['CA1822', 'CS0103', 'CS0168', 'IDE0090']);
        fireEvent.click(screen.getByLabelText('Sort by Code'));
        expect(codes()).toEqual(['IDE0090', 'CS0168', 'CS0103', 'CA1822']);
        fireEvent.click(screen.getByLabelText('Sort by Line'));
        expect(codes()).toEqual(['CA1822', 'CS0168', 'CS0103', 'IDE0090']);
    });

    it('searches all columns', () => {
        renderList();
        fireEvent.change(screen.getByLabelText('Search Error List'), { target: { value: 'launchinfo' } });
        expect(codes()).toEqual(['CS0168']);
        fireEvent.change(screen.getByLabelText('Search Error List'), { target: { value: 'nothing like it' } });
        expect(screen.getByText('No entries match the search or the filters.')).toBeInTheDocument();
    });

    it('filters a column by its values', () => {
        renderList();
        fireEvent.click(screen.getByRole('button', { name: 'Filter Project' }));
        const menu = screen.getByRole('group', { name: 'Filter Project' });
        fireEvent.click(within(menu).getByLabelText('Api'));
        expect(codes()).toEqual(['CS0168']);
        fireEvent.click(within(menu).getByLabelText('(Select all)'));
        expect(codes()).toHaveLength(4);
    });

    // #94: keyboard only and screen readers
    it('the sort headers take the focus and sort with Enter and Space', () => {
        renderList();
        const sort = screen.getByRole('button', { name: 'Sort by Code' });
        expect(sort.tabIndex).toBe(0);
        fireEvent.keyDown(sort, { key: 'Enter' });
        expect(codes()).toEqual(['CA1822', 'CS0103', 'CS0168', 'IDE0090']);
        fireEvent.keyDown(sort, { key: ' ' });
        expect(codes()).toEqual(['IDE0090', 'CS0168', 'CS0103', 'CA1822']);
    });

    it('Escape closes a column filter and gives the focus back to its button', () => {
        renderList();
        const button = screen.getByRole('button', { name: 'Filter Code' });
        fireEvent.click(button);
        expect(button.getAttribute('aria-expanded')).toBe('true');
        const group = screen.getByRole('group', { name: 'Filter Code' });
        fireEvent.keyDown(within(group).getByLabelText('(Select all)'), { key: 'Escape' });
        expect(screen.queryByRole('group', { name: 'Filter Code' })).toBeNull();
        expect(document.activeElement).toBe(button);
    });

    it('Up, Down, Home and End move between the rows', () => {
        renderList();
        const [, first, second, , last] = screen.getAllByRole('row');
        first.focus();
        fireEvent.keyDown(first, { key: 'ArrowDown' });
        expect(document.activeElement).toBe(second);
        fireEvent.keyDown(second, { key: 'ArrowUp' });
        expect(document.activeElement).toBe(first);
        fireEvent.keyDown(first, { key: 'End' });
        expect(document.activeElement).toBe(last);
        fireEvent.keyDown(last, { key: 'Home' });
        expect(document.activeElement).toBe(first);
    });

    it('the rows are one Tab stop (#202): the first row, then the row last moved to; links only in that row, after it', () => {
        renderList();
        const tabStops = () => [...document.querySelectorAll<HTMLElement>('tbody tr, tbody a')].filter(element => element.tabIndex >= 0)
            .map(element => element.tagName === 'A' ? `link ${element.textContent}` : within(element).getAllByRole('cell')[1].textContent);
        expect(tabStops()).toEqual(['CS0103', 'link CS0103']);
        const [, first, second, third] = screen.getAllByRole('row');
        first.focus();
        fireEvent.keyDown(first, { key: 'ArrowDown' });
        expect(tabStops()).toEqual(['CS0168', 'link CS0168']);
        act(() => third.focus());
        expect(tabStops()).toEqual(['IDE0090']);
        expect(second.tabIndex).toBe(-1);
    });

    it('Page Down and Page Up move a page of rows, stopping at the ends', () => {
        renderList();
        const [, first, , , last] = screen.getAllByRole('row');
        first.focus();
        fireEvent.keyDown(first, { key: 'PageDown' });
        expect(document.activeElement).toBe(last);
        fireEvent.keyDown(last, { key: 'PageUp' });
        expect(document.activeElement).toBe(first);
    });

    it('a row\'s severity icon has a name, not only its colour', () => {
        renderList();
        expect(screen.getAllByRole('img').map(icon => icon.getAttribute('aria-label'))).toEqual(['Error', 'Warning', 'Message', 'Warning']);
    });

    it('hides severities whose toggle is off and sends toggles to the extension', () => {
        const { sent } = renderList({ errors: true, warnings: false, infos: true });
        expect(codes()).toEqual(['CS0103', 'IDE0090']);
        fireEvent.click(screen.getByText('2 Warnings'));
        expect(sent[sent.length - 1]).toEqual({ type: 'toggle', severity: 'warnings' });
    });

    it('opens the file on double-click or Enter, and the docs from the code', () => {
        const { sent } = renderList();
        fireEvent.doubleClick(screen.getAllByRole('row')[1]);
        expect(sent[sent.length - 1]).toEqual({ type: 'open', filePath: '/repo/Api/Program.cs', line: 12, column: 1 });
        fireEvent.keyDown(screen.getAllByRole('row')[2], { key: 'Enter' });
        expect(sent[sent.length - 1]).toMatchObject({ type: 'open', line: 8 });
        fireEvent.click(screen.getByText('CS0103'));
        expect(sent[sent.length - 1]).toEqual({ type: 'openUrl', url: 'https://learn.microsoft.com/cs0103' });
    });

    describe('links (issue #138)', () => {
        it('links the code to its help page: a real link, reachable with Tab, opened by the extension and not by the page', () => {
            const { sent } = renderList();
            const link = screen.getByRole('link', { name: 'CS0103' });
            expect(link).toHaveAttribute('href', 'https://learn.microsoft.com/cs0103');
            expect(link).not.toHaveAttribute('tabindex', '-1');
            // fireEvent returns false when the default (the page navigating) was prevented
            expect(fireEvent.click(link)).toBe(false);
            expect(sent[sent.length - 1]).toEqual({ type: 'openUrl', url: 'https://learn.microsoft.com/cs0103' });
            expect(sent.filter(m => m.type === 'open')).toEqual([]);
        });

        it('shows a code without a help link as text', () => {
            renderList();
            expect(screen.queryByRole('link', { name: 'CA1822' })).toBeNull();
            expect(screen.getByText('CA1822')).toBeInTheDocument();
        });

        it('Enter on the link opens the link (its click), not the location; Enter on the row still opens the location', () => {
            const { sent } = renderList();
            fireEvent.keyDown(screen.getByRole('link', { name: 'CS0103' }), { key: 'Enter' });
            expect(sent.filter(m => m.type === 'open')).toEqual([]);
            fireEvent.keyDown(screen.getAllByRole('row')[1], { key: 'Enter' });
            expect(sent[sent.length - 1]).toMatchObject({ type: 'open', line: 12 });
        });

        it('links the URLs in the description', () => {
            const { sent } = renderList(allShown, [row('error', 'CS9999', 'Api', 'A.cs', 1, 'Broken, see https://example.com/help. Or not')]);
            const cell = within(screen.getAllByRole('row')[1]).getAllByRole('cell')[2];
            expect(cell).toHaveTextContent('Broken, see https://example.com/help. Or not');
            const link = within(cell).getByRole('link', { name: 'https://example.com/help' });
            expect(link).toHaveAttribute('href', 'https://example.com/help');
            expect(fireEvent.click(link)).toBe(false);
            expect(sent[sent.length - 1]).toEqual({ type: 'openUrl', url: 'https://example.com/help' });
        });
    });

    describe('context menu and copy (issue #137)', () => {
        const context = (r: HTMLElement) => JSON.parse(r.getAttribute('data-vscode-context') ?? '{}');
        const copyEvent = () => {
            const data: Record<string, string> = {};
            const event = new Event('copy', { bubbles: true, cancelable: true });
            Object.defineProperty(event, 'clipboardData', { value: { setData: (type: string, text: string) => { data[type] = text; } } });
            return { event, data };
        };
        const selectText = (node: Node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            window.getSelection()!.removeAllRanges();
            window.getSelection()!.addRange(range);
        };
        afterEach(() => window.getSelection()?.removeAllRanges());

        it('gives every row the context of its native menu, without VS Code\'s Cut, Copy and Paste', () => {
            renderList();
            const [, first, , , last] = screen.getAllByRole('row');
            expect(context(first)).toEqual({ webviewSection: 'errorListRow', errorListRowId: rows[0].id, errorListHasHelp: true, preventDefaultContextMenuItems: true });
            // CA1822 has no help link in the test rows: no Show Error Help
            expect(context(last)).toMatchObject({ errorListRowId: rows[3].id, errorListHasHelp: false });
        });

        it('a right-click focuses the row, as Visual Studio selects it', () => {
            renderList();
            const second = screen.getAllByRole('row')[2];
            fireEvent.contextMenu(second);
            expect(document.activeElement).toBe(second);
        });

        it('Ctrl+C on a focused row copies it with the column names, as Visual Studio does', () => {
            renderList();
            const first = screen.getAllByRole('row')[1];
            first.focus();
            const { event, data } = copyEvent();
            first.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(true);
            expect(data['text/plain']).toBe(rowsAsText([rows[0]]));
        });

        it('Ctrl+C with selected text copies the text (better than Visual Studio, which copies whole rows only)', () => {
            renderList();
            const first = screen.getAllByRole('row')[1];
            first.focus();
            selectText(within(first).getAllByRole('cell')[2]);
            const { event, data } = copyEvent();
            first.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
            expect(data).toEqual({});
        });

        it('Ctrl+C elsewhere (the search box) is left to the browser', () => {
            renderList();
            const search = screen.getByLabelText('Search Error List');
            search.focus();
            const { event } = copyEvent();
            search.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
        });

        it('Copy of the menu sends the row as text, or the selected text when there is a selection', () => {
            const { sent, receive } = renderList();
            receive({ type: 'copy', rowId: rows[1].id });
            expect(sent[sent.length - 1]).toEqual({ type: 'copyText', text: rowsAsText([rows[1]]) });
            const first = screen.getAllByRole('row')[1];
            selectText(within(first).getAllByRole('cell')[2]);
            receive({ type: 'copy', rowId: rows[0].id });
            expect(sent[sent.length - 1]).toEqual({ type: 'copyText', text: "The name 'foo' does not exist in the current context" });
        });

        it('a right-click on another row than the selected text drops the selection: Copy then copies that row', () => {
            const { sent, receive } = renderList();
            const [, first, second] = screen.getAllByRole('row');
            selectText(within(first).getAllByRole('cell')[2]);
            fireEvent.contextMenu(second);
            expect(window.getSelection()?.toString()).toBe('');
            receive({ type: 'copy', rowId: rows[1].id });
            expect(sent[sent.length - 1]).toEqual({ type: 'copyText', text: rowsAsText([rows[1]]) });
        });

        it('a right-click on the selected text keeps it', () => {
            renderList();
            const first = screen.getAllByRole('row')[1];
            const cell = within(first).getAllByRole('cell')[2];
            selectText(cell);
            fireEvent.contextMenu(cell);
            expect(window.getSelection()?.toString()).toBe("The name 'foo' does not exist in the current context");
        });

        it('Copy from a key binding (no row) copies the focused row', () => {
            const { sent, receive } = renderList();
            screen.getAllByRole('row')[3].focus();
            receive({ type: 'copy' });
            expect(sent[sent.length - 1]).toEqual({ type: 'copyText', text: rowsAsText([rows[2]]) });
        });
    });

    it('explains an empty list', () => {
        renderList(allShown, []);
        expect(screen.getByText('No errors, warnings or messages. Build the solution to check every file.')).toBeInTheDocument();
    });

    it('says when the toggles hide everything', () => {
        renderList({ errors: false, warnings: false, infos: false });
        expect(screen.getByText('4 entries hidden by the toggles.')).toBeInTheDocument();
    });
});

describe('visibleRows', () => {
    it('combines toggles, search and column filters', () => {
        expect(visibleRows(rows, { errors: true, warnings: true, infos: false }, 'program', { code: new Set(['CS0103']) }).map(r => r.code)).toEqual([]);
        expect(visibleRows(rows, allShown, '', { file: new Set(['Program.cs']) }).map(r => r.code)).toEqual(['CS0168', 'CA1822']);
    });

    it('shows the node the list is narrowed to and clears it on a click', () => {
        const { sent, receive } = renderList();
        receive({ type: 'rows', rows: [rows[0]], filter: allShown, summary: { errors: 1, warnings: 0, infos: 0 }, hasSolution: true, scope: 'Api' });
        fireEvent.click(screen.getByTitle('Show the whole solution again'));
        expect(sent).toContainEqual({ type: 'clearScope' });
        expect(screen.getByTitle('Show the whole solution again')).toHaveTextContent('Api');
    });

    it('names the severity on the chip when the list is narrowed to one severity of the node (#93)', () => {
        const { receive } = renderList();
        receive({ type: 'rows', rows: [rows[1]], filter: allShown, summary: { errors: 0, warnings: 1, infos: 0 }, hasSolution: true, scope: 'Api', scopeSeverity: 'warning' });
        expect(screen.getByTitle('Show the whole solution again')).toHaveTextContent('Warnings in Api');
        receive({ type: 'rows', rows: [], filter: allShown, summary: { errors: 0, warnings: 0, infos: 0 }, hasSolution: true, scope: 'Api', scopeSeverity: 'error' });
        expect(screen.getByTitle('Show the whole solution again')).toHaveTextContent('Errors in Api');
        expect(screen.getByText('No errors in Api.')).toBeInTheDocument();
        receive({ type: 'rows', rows: [], filter: allShown, summary: { errors: 0, warnings: 0, infos: 0 }, hasSolution: true, scope: 'Api', scopeSeverity: 'info' });
        expect(screen.getByTitle('Show the whole solution again')).toHaveTextContent('Messages in Api');
    });

    it('says so when nothing is listed for the node', () => {
        const { receive } = renderList();
        receive({ type: 'rows', rows: [], filter: allShown, summary: { errors: 0, warnings: 0, infos: 0 }, hasSolution: true, scope: 'Api' });
        expect(screen.getByText('No errors, warnings or messages in Api.')).toBeInTheDocument();
    });

    it('resizes a column by dragging its border, and resets it on a double click', () => {
        renderList();
        const width = () => (document.querySelectorAll('col')[1] as HTMLElement).style.width;
        expect(width()).toBe('110px');
        const handle = screen.getByLabelText('Resize Code column');
        fireEvent.mouseDown(handle, { clientX: 100 });
        fireEvent.mouseMove(document, { clientX: 160 });
        fireEvent.mouseUp(document);
        expect(width()).toBe('60px');
        fireEvent.mouseMove(document, { clientX: 400 });
        expect(width()).toBe('60px');
        fireEvent.doubleClick(handle);
        expect(width()).toBe('110px');
    });
});

describe('the contract with ErrorListViewProvider', () => {
    requestContract(errorListRequests, {
        ready: { type: 'ready' },
        clearScope: { type: 'clearScope' },
        open: { type: 'open', filePath: '/repo/Api/Program.cs', line: 3, column: 7 },
        toggle: { type: 'toggle', severity: 'warnings' },
        openUrl: { type: 'openUrl', url: 'https://learn.microsoft.com/dotnet/csharp/misc/cs0103' },
        copyText: { type: 'copyText', text: 'Error\tCS0103\tThe name x does not exist' },
    });
    pageContract<ErrorListMessage>({
        rows: { type: 'rows', rows, filter: allShown, summary: { errors: 1, warnings: 2, infos: 1 }, hasSolution: true, scope: 'Api' },
        copy: { type: 'copy', rowId: rows[0].id },
    }, () => { renderList(); });
});
