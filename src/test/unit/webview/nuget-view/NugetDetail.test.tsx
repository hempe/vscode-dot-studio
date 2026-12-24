import { render, screen } from '@testing-library/react';
import NugetDetail from '../../../../webview/nuget-view/components/NugetDetail';

describe('NugetDetail: long values', () => {
    it('wraps a long link (a license URL ran out of the details pane)', () => {
        const licenseUrl = 'https://www.nuget.org/packages/Microsoft.CodeAnalysis.CSharp.Workspaces/5.13.0/license';
        render(<NugetDetail selectedPackage={{ id: 'Microsoft.CodeAnalysis.CSharp.Workspaces', currentVersion: '5.13.0', licenseUrl, projectUrl: licenseUrl } as any} />);

        for (const link of screen.getAllByText(licenseUrl)) {
            const cell = link.parentElement!;
            expect(cell.style.overflowWrap).toBe('anywhere');
            expect(cell.style.minWidth).toMatch(/^0(px)?$/);
        }
    });
});

describe('NugetDetail: the description', () => {
    it('wraps a long word (Roslyn\'s description has a commit URL that ran out of a narrow details pane)', () => {
        const description = '.NET Compiler Platform ("Roslyn") support for C#. Built from https://github.com/dotnet/roslyn/commit/efce03834f5f09f0113627c85de5a2fab93c0950.';
        render(<NugetDetail selectedPackage={{ id: 'Microsoft.CodeAnalysis.CSharp', currentVersion: '5.13.0', description } as any} />);

        expect(screen.getByText(description).style.overflowWrap).toBe('anywhere');
    });
});

describe('NugetDetail: links from the feed', () => {
    it('makes only http(s) URLs links: a feed\'s project or license URL with another scheme is shown as text', () => {
        const projectUrl = 'vscode://some.extension/run?arg=1';
        const licenseUrl = 'command:workbench.action.terminal.new';
        render(<NugetDetail selectedPackage={{ id: 'Evil', currentVersion: '1.0.0', projectUrl, licenseUrl } as any} />);

        expect(screen.getByText(projectUrl).closest('a')).toBeNull();
        expect(screen.getByText(licenseUrl).closest('a')).toBeNull();
    });

    it('keeps https links', () => {
        const projectUrl = 'https://github.com/example/lib';
        render(<NugetDetail selectedPackage={{ id: 'Lib', currentVersion: '1.0.0', projectUrl } as any} />);

        expect(screen.getByText(projectUrl).closest('a')?.getAttribute('href')).toBe(projectUrl);
    });
});
