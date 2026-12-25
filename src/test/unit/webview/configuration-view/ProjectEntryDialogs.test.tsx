import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from '@testing-library/react';
import { EditProjectEntries, NewProjectEntry } from '../../../../webview/configuration-view/ProjectEntryDialogs';
import { ConfigurationManagerProject, ConfigurationManagerRequest } from '../../../../types/configurationManager';

const web: ConfigurationManagerProject = { path: 'src/Web/Web.csproj', name: 'Web', configurations: ['Debug', 'Release'], platforms: ['Any CPU', 'x86'] };

function choose(label: string, value: string) {
    fireEvent.click(screen.getByLabelText(label));
    fireEvent.click(screen.getAllByRole('option').find(o => o.textContent === value)!);
}

describe('New Project Platform', () => {
    const open = (current = 'Any CPU') => {
        const sent: ConfigurationManagerRequest[] = [];
        const close = vi.fn();
        render(<NewProjectEntry part="platform" project={web} current={current} configuration="Debug" platform="Any CPU" post={r => sent.push(r)} onClose={close} />);
        return { sent, close };
    };

    it('offers the platforms the project does not have, copies from the one it builds in, and creates solution platforms by default', () => {
        const { sent, close } = open();
        fireEvent.click(screen.getByLabelText('New platform'));
        expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['x64', 'ARM64', 'ARM32']);
        fireEvent.click(screen.getByRole('option', { name: 'ARM64' }));
        expect(screen.getByLabelText('Copy settings from').textContent).toContain('Any CPU');
        expect((screen.getByLabelText('Create new solution platforms') as HTMLInputElement).checked).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'OK' }));
        expect(sent).toEqual([{ type: 'addProjectPlatform', project: 'src/Web/Web.csproj', name: 'ARM64', copyFrom: 'Any CPU', createSolutionPlatforms: true, configuration: 'Debug', platform: 'Any CPU' }]);
        expect(close).toHaveBeenCalled();
    });

    it('copies nothing with <Empty>, and leaves the solution alone without the checkbox', () => {
        const { sent } = open('x86');
        choose('Copy settings from', '<Empty>');
        fireEvent.click(screen.getByLabelText('Create new solution platforms'));
        fireEvent.click(screen.getByRole('button', { name: 'OK' }));
        expect(sent).toEqual([{ type: 'addProjectPlatform', project: 'src/Web/Web.csproj', name: 'x64', copyFrom: undefined, createSolutionPlatforms: false, configuration: 'Debug', platform: 'Any CPU' }]);
    });

    it('Cancel and Escape close without a request', () => {
        const { sent, close } = open();
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(close).toHaveBeenCalledTimes(2);
        expect(sent).toEqual([]);
    });
});

describe('New Project Configuration', () => {
    it('takes a typed name; OK stays disabled while it is empty', () => {
        const sent: ConfigurationManagerRequest[] = [];
        render(<NewProjectEntry part="configuration" project={web} current="Release" configuration="Release" platform="Any CPU" post={r => sent.push(r)} onClose={() => undefined} />);
        expect(screen.getByRole('dialog', { name: 'New Project Configuration: Web' })).toBeTruthy();
        expect((screen.getByRole('button', { name: 'OK' }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Staging' } });
        fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Enter' });
        expect(sent).toEqual([{
            type: 'addProjectConfiguration', project: 'src/Web/Web.csproj', name: 'Staging', copyFrom: 'Release', createSolutionConfigurations: true, configuration: 'Release', platform: 'Any CPU',
        }]);
    });
});

describe('Edit Project Platforms', () => {
    const open = (project = web) => {
        const sent: ConfigurationManagerRequest[] = [];
        const close = vi.fn();
        render(<EditProjectEntries part="platform" project={project} post={r => sent.push(r)} onClose={close} />);
        return { sent, close };
    };

    it('renames and removes the project\'s platforms', () => {
        const { sent, close } = open();
        expect(screen.getByRole('dialog', { name: 'Edit Project Platforms: Web' })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Rename x86' }));
        const input = screen.getByLabelText('New name for x86');
        fireEvent.change(input, { target: { value: 'x64' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        fireEvent.click(screen.getByRole('button', { name: 'Remove x86' }));
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(sent).toEqual([
            { type: 'renameProjectPlatform', project: 'src/Web/Web.csproj', from: 'x86', to: 'x64' },
            { type: 'removeProjectPlatform', project: 'src/Web/Web.csproj', name: 'x86' },
        ]);
        expect(close).toHaveBeenCalled();
    });

    it('cannot remove the last one', () => {
        open({ ...web, platforms: ['Any CPU'] });
        expect((screen.getByRole('button', { name: 'Remove Any CPU' }) as HTMLButtonElement).disabled).toBe(true);
    });
});

describe('the dialogs closing', () => {
    // Chromium's scrollIntoView returns a promise (VS Code 1.151, seen on Windows CI): an effect that returns it has React call
    // it as the cleanup when the dialog closes ("destroy is not a function"), and the Configuration Manager tab shows its error page
    const proto = Element.prototype as { scrollIntoView?: unknown };
    const original = proto.scrollIntoView;
    beforeEach(() => { proto.scrollIntoView = () => Promise.resolve(); });
    afterEach(() => { proto.scrollIntoView = original; });

    it('New Project Platform closes without an error when scrollIntoView returns a promise', () => {
        const { unmount } = render(<NewProjectEntry part="platform" project={web} current="Any CPU" configuration="Debug" platform="Any CPU" post={() => undefined} onClose={() => undefined} />);
        expect(() => unmount()).not.toThrow();
    });

    it('Edit Project Platforms closes without an error when scrollIntoView returns a promise', () => {
        const { unmount } = render(<EditProjectEntries part="platform" project={web} post={() => undefined} onClose={() => undefined} />);
        expect(() => unmount()).not.toThrow();
    });
});
