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
