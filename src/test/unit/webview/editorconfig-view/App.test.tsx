import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../../../webview/editorconfig-view/App';
import type { EditorConfigMessage, EditorConfigRequest, EditorConfigState } from '../../../../types/editorConfig';
import { editorConfigRequests } from '../../../../types/editorConfig';
import { pageContract, requestContract } from '../../helpers/contractTest';

const STATE: EditorConfigState = {
    file: 'src/.editorconfig',
    whitespace: [
        { id: 'indent_style', key: 'indent_style', group: 'Indentation and spacing', description: 'Use Tabs', control: 'checkbox', options: [], value: 'false', location: '' },
        {
            id: 'indent_size', key: 'indent_size', group: 'Indentation and spacing', description: 'Indentation Size', control: 'list',
            options: [{ value: '2', label: '2' }, { value: '4', label: '4' }], value: '4', location: '.editorconfig',
        },
        { id: 'csharp_new_line_before_open_brace#types', key: 'csharp_new_line_before_open_brace', group: 'New line preferences', description: 'Place open brace on new line for types', control: 'checkbox', options: [], value: 'true', location: '' },
    ],
    codeStyle: [{
        id: 'csharp_style_var_elsewhere', key: 'csharp_style_var_elsewhere', group: "'var' preferences", description: 'Elsewhere', control: 'list',
        options: [{ value: 'true', label: "Prefer 'var'" }, { value: 'false', label: 'Prefer explicit type' }], value: 'false', severity: 'silent', location: '',
    }],
    naming: [{ rule: 'types_should_be_pascal_case', symbols: 'types', style: 'pascal_case', severity: 'suggestion', location: '' }],
    namingStyles: ['pascal_case', 'begins_with_i'],
    analyzers: [
        { id: 'CA1000', title: 'Do not declare static members on generic types', category: 'Design', location: '' },
        { id: 'CA2000', title: 'Dispose objects before losing scope', category: 'Reliability', severity: 'warning', location: '.editorconfig' },
    ],
};

const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });

function open(state: EditorConfigState = STATE) {
    const sent: EditorConfigRequest[] = [];
    render(<App api={{ postMessage: request => sent.push(request) }} />);
    send({ type: 'state', state });
    return sent;
}

describe('EditorConfig designer page', () => {
    it('asks for the state, then shows the tabs of Visual Studio\'s designer with Whitespace first', () => {
        const sent = open();
        expect(sent[0]).toEqual({ type: 'ready' });
        expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Whitespace', 'Code Style', 'Naming Style', 'Analyzers']);
        expect(screen.getByTestId('tab-whitespace').getAttribute('aria-selected')).toBe('true');
        expect(screen.getByText('Indentation and spacing')).toBeTruthy();
        expect(screen.getByText('(2)')).toBeTruthy();
    });

    it('a checkbox and a list write their value; the location says Default or the file', () => {
        const sent = open();
        fireEvent.click(screen.getByTestId('value-indent_style'));
        fireEvent.change(screen.getByTestId('value-indent_size'), { target: { value: '2' } });
        fireEvent.click(screen.getByTestId('value-csharp_new_line_before_open_brace#types'));
        expect(sent.slice(1)).toEqual([
            { type: 'setValue', id: 'indent_style', value: 'true' },
            { type: 'setValue', id: 'indent_size', value: '2' },
            { type: 'setValue', id: 'csharp_new_line_before_open_brace#types', value: 'false' },
        ]);
        expect(screen.getByTestId('setting-indent_style').textContent).toContain('Default');
        expect(screen.getByTestId('setting-indent_size').textContent).toContain('.editorconfig');
    });

    it('Code Style: value and severity (no Disabled: Visual Studio turns a style off by its value)', () => {
        const sent = open();
        fireEvent.click(screen.getByTestId('tab-codeStyle'));
        const severity = screen.getByTestId('severity-csharp_style_var_elsewhere') as HTMLSelectElement;
        expect([...severity.options].map(option => option.textContent)).toEqual(['Refactoring Only', 'Suggestion', 'Warning', 'Error']);
        fireEvent.change(severity, { target: { value: 'warning' } });
        fireEvent.change(screen.getByTestId('value-csharp_style_var_elsewhere'), { target: { value: 'true' } });
        expect(sent.slice(1)).toEqual([
            { type: 'setSeverity', id: 'csharp_style_var_elsewhere', severity: 'warning' },
            { type: 'setValue', id: 'csharp_style_var_elsewhere', value: 'true' },
        ]);
    });

    it('Code Style: a severity `none` in the file shows as Disabled (not as Refactoring Only)', () => {
        open({ ...STATE, codeStyle: [{ ...STATE.codeStyle[0], severity: 'none' }] });
        fireEvent.click(screen.getByTestId('tab-codeStyle'));
        expect((screen.getByTestId('severity-csharp_style_var_elsewhere') as HTMLSelectElement).selectedOptions[0].textContent).toBe('Disabled');
    });

    it('Naming Style: the rule\'s style and severity', () => {
        const sent = open();
        fireEvent.click(screen.getByTestId('tab-naming'));
        fireEvent.change(screen.getByTestId('style-types_should_be_pascal_case'), { target: { value: 'begins_with_i' } });
        fireEvent.change(screen.getByTestId('severity-types_should_be_pascal_case'), { target: { value: 'none' } });
        expect(sent.slice(1)).toEqual([
            { type: 'setNamingStyle', rule: 'types_should_be_pascal_case', style: 'begins_with_i' },
            { type: 'setNamingSeverity', rule: 'types_should_be_pascal_case', severity: 'none' },
        ]);
    });

    it('Analyzers: grouped by category; a rule not set shows Default, a change writes its severity', () => {
        const sent = open();
        fireEvent.click(screen.getByTestId('tab-analyzers'));
        expect((screen.getByTestId('severity-CA1000') as HTMLSelectElement).selectedOptions[0].textContent).toBe('Default');
        fireEvent.change(screen.getByTestId('severity-CA1000'), { target: { value: 'error' } });
        expect(sent[sent.length - 1]).toEqual({ type: 'setAnalyzerSeverity', id: 'CA1000', severity: 'error' });
        fireEvent.change(screen.getByTestId('severity-CA2000'), { target: { value: 'default' } });
        expect(sent[sent.length - 1]).toEqual({ type: 'setAnalyzerSeverity', id: 'CA2000', severity: 'default' });
        expect(screen.getByText('Design')).toBeTruthy();
        expect(screen.getByText('Reliability')).toBeTruthy();
    });

    it('Analyzers: while the SDK\'s rules are read, it says so', () => {
        open({ ...STATE, analyzers: [], analyzersLoading: true });
        fireEvent.click(screen.getByTestId('tab-analyzers'));
        expect(screen.getByRole('status').textContent).toBe('Reading the analyzer rules of the .NET SDK...');
    });

    it('Search Settings filters by description, group, key and value texts; a group collapses', () => {
        open();
        fireEvent.change(screen.getByLabelText('Search Settings'), { target: { value: 'tabs' } });
        expect(screen.queryByTestId('setting-indent_style')).toBeTruthy();
        expect(screen.queryByTestId('setting-indent_size')).toBeNull();
        fireEvent.change(screen.getByLabelText('Search Settings'), { target: { value: '' } });
        fireEvent.click(screen.getByText('New line preferences'));
        expect(screen.queryByTestId('setting-csharp_new_line_before_open_brace#types')).toBeNull();
    });

    it('Open in Text Editor asks for the text editor; a refusal is shown', () => {
        const sent = open();
        fireEvent.click(screen.getByText('Open in Text Editor'));
        expect(sent[sent.length - 1]).toEqual({ type: 'openText' });
        send({ type: 'refused', message: 'The file is read-only.' });
        expect(screen.getByRole('alert').textContent).toBe('The file is read-only.');
    });

    requestContract(editorConfigRequests, {
        ready: { type: 'ready' },
        setValue: { type: 'setValue', id: 'indent_size', value: '2' },
        setSeverity: { type: 'setSeverity', id: 'csharp_style_var_elsewhere', severity: 'warning' },
        setNamingStyle: { type: 'setNamingStyle', rule: 'types_should_be_pascal_case', style: 'begins_with_i' },
        setNamingSeverity: { type: 'setNamingSeverity', rule: 'types_should_be_pascal_case', severity: 'error' },
        setAnalyzerSeverity: { type: 'setAnalyzerSeverity', id: 'CA1000', severity: 'default' },
        openText: { type: 'openText' },
    });
    pageContract<EditorConfigMessage>({
        state: { type: 'state', state: STATE },
        refused: { type: 'refused', message: 'No.' },
    }, () => {
        render(<App api={{ postMessage: () => undefined }} />);
        send({ type: 'state', state: STATE });
    });
});
