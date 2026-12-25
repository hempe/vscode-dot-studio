import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
// vscrui ships ES modules only; the list uses just its Checkbox (Updates tab)
vi.mock('vscrui', () => ({ Checkbox: () => null }));

import { PackageList } from '../../../../webview/nuget-view/components/PackageList';

const transitive = [
    { id: 'Microsoft.Data.Sqlite.Core', currentVersion: '10.0.13', transitiveReferencedBy: ['Microsoft.EntityFrameworkCore.Sqlite'] },
    { id: 'SQLitePCLRaw.core', currentVersion: '2.1.13', transitiveReferencedBy: ['Microsoft.EntityFrameworkCore.Sqlite'] },
] as any[];

const props = {
    includePrerelease: false,
    emptyMessage: '',
    selectedPackage: null,
    selectedItemRef: createRef<HTMLDivElement>(),
    getPackageIconUrl: () => '',
    title: 'Transitive packages',
    getNote: (pkg: any) => `Transitively referenced by ${pkg.transitiveReferencedBy.join(', ')}`,
};

describe('PackageList: the Installed tab\'s "Transitive packages" section', () => {
    it('shows only its title and count while collapsed, and expands on click', () => {
        const toggle = vi.fn();
        render(<PackageList {...props} packages={transitive} selectedIndex={-1} onPackageSelect={vi.fn()} collapsed onToggleCollapsed={toggle} />);

        expect(screen.getByRole('button').textContent).toBe('▸ Transitive packages (2)');
        expect(screen.queryByText('SQLitePCLRaw.core')).toBeNull();

        fireEvent.click(screen.getByRole('button'));
        expect(toggle).toHaveBeenCalled();
    });

    it('lists the packages with what brings them in, numbered after the top-level packages', () => {
        const select = vi.fn();
        render(<PackageList {...props} packages={transitive} selectedIndex={4} onPackageSelect={select} collapsed={false} onToggleCollapsed={vi.fn()} indexOffset={3} />);

        expect(screen.getAllByText('Transitively referenced by Microsoft.EntityFrameworkCore.Sqlite')).toHaveLength(2);
        fireEvent.click(screen.getByText('Microsoft.Data.Sqlite.Core'));
        expect(select).toHaveBeenCalledWith(transitive[0], 3);
    });
});

describe('PackageList: the selected row', () => {
    const packages = [
        { id: 'Serilog', currentVersion: '4.0.0', authors: ['Serilog Contributors'], description: 'Simple .NET logging', projects: [] },
        { id: 'Newtonsoft.Json', currentVersion: '13.0.3', authors: ['James Newton-King'], description: 'Json.NET', projects: [] },
    ] as any[];

    it('draws all its text in the selection\'s text colour (the description colour on the selection was below 4.5:1 in Dark Modern)', () => {
        render(<PackageList {...props} getNote={undefined} packages={packages} selectedIndex={0} onPackageSelect={vi.fn()} />);
        const [selected, other] = screen.getAllByRole('option');

        expect(selected.style.color).toBe('var(--vscode-list-activeSelectionForeground)');
        for (const text of ['Serilog', 'by Serilog Contributors', 'Simple .NET logging', 'v4.0.0']) {
            const element = screen.getByText(text);
            expect(selected.contains(element)).toBe(true);
            expect(element.style.color).toBe('inherit');
        }
        expect(other.style.color).toBe('');
        expect(screen.getByText('by James Newton-King').style.color).toBe('var(--vscode-descriptionForeground)');
        expect(screen.getByText('Newtonsoft.Json').style.color).toBe('var(--vscode-foreground)');
    });
});

describe('PackageList: the advisory badges', () => {
    it('writes "deprecated" in black on the warning colour (the editor background, white in Light Modern, was 3.1:1 on its yellow)', () => {
        const pkg = { id: 'Old.Package', currentVersion: '1.0.0', projects: [] } as any;
        render(<PackageList {...props} getNote={undefined} packages={[pkg]} selectedIndex={-1} onPackageSelect={vi.fn()}
            getAdvisory={() => (({
                deprecation: { reasons: ['Legacy'] },
                vulnerabilities: [{ severity: 'High', url: '' }]
            }) as any)} />);

        const deprecated = screen.getByText('deprecated');
        expect(deprecated.style.background).toBe('var(--vscode-editorWarning-foreground)');
        expect(deprecated.style.color).toBe('rgb(0, 0, 0)');
        expect(screen.getByText('vulnerable: high').style.color).toBe('var(--vscode-editor-background)');
    });
});

describe('PackageList: long package ids', () => {
    it('wraps the id (microsoft.artifacts.credentialprovider.nuget.tool ran into the version column)', () => {
        const pkg = { id: 'microsoft.artifacts.credentialprovider.nuget.tool', currentVersion: '2.0.0', projects: [] } as any;
        render(<PackageList {...props} getNote={undefined} packages={[pkg]} selectedIndex={-1} onPackageSelect={vi.fn()} />);

        expect(screen.getByText(pkg.id).style.overflowWrap).toBe('anywhere');
    });
});

describe('PackageList: a narrow list', () => {
    it('puts the version below the text instead of squeezing the text column (13 px wide in a 141 px Updates list, its description ran out of it)', () => {
        const pkg = { id: 'Microsoft.AspNetCore.TestHost', currentVersion: '10.0.0', description: 'ASP.NET Core web server for writing and running tests.', projects: [] } as any;
        render(<PackageList {...props} getNote={undefined} packages={[pkg]} selectedIndex={-1} onPackageSelect={vi.fn()} />);

        const text = screen.getByText(pkg.description).parentElement!;
        const version = screen.getByText('v10.0.0').parentElement!;
        const details = text.parentElement!;
        expect(version.parentElement).toBe(details);
        expect(details.style.flexWrap).toBe('wrap');
        // the text column keeps at least 6em before the version moves to a line of its own (right-aligned there too)
        expect(text.style.flexBasis).toBe('6em');
        expect(text.style.flexGrow).toBe('1');
        expect(version.style.flexShrink).toBe('0');
        expect(version.style.marginLeft).toBe('auto');
    });
});
