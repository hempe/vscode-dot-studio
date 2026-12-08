// Update... on a package in the Solution Explorer opens the NuGet manager at that package, as in Visual Studio (NuGet 5.9):
// the Updates tab with it selected, or Installed when it has no update
import { openAtTarget } from '../../../../webview/nuget-view/openAt';

const pkg = (id: string) => ({ id, version: '1.0.0' });

describe('openAtTarget', () => {
    it('selects the package on Updates when it has an update', () => {
        expect(openAtTarget({ packageId: 'Serilog' }, { installed: [pkg('Serilog')], updates: [pkg('Serilog')], fresh: false }))
            .toEqual({ tab: 'updates', packageId: 'Serilog' });
    });

    it('finds it whatever the case of the id', () => {
        expect(openAtTarget({ packageId: 'serilog' }, { installed: [], updates: [pkg('Serilog')], fresh: true }))
            .toEqual({ tab: 'updates', packageId: 'Serilog' });
    });

    it('waits while the updates are still being worked out', () => {
        expect(openAtTarget({ packageId: 'Serilog' }, { installed: [pkg('Serilog')], updates: [], fresh: false })).toBe('wait');
    });

    it('selects it on Installed when it has no update', () => {
        expect(openAtTarget({ packageId: 'Serilog' }, { installed: [pkg('Serilog')], updates: [pkg('Other')], fresh: true }))
            .toEqual({ tab: 'installed', packageId: 'Serilog' });
    });

    it('waits when fresh data came without the lists (a failed lookup sends nothing)', () => {
        expect(openAtTarget({ packageId: 'Serilog' }, { installed: [], updates: [], fresh: true })).toBe('wait');
    });

    it('shows Installed without a selection when the project does not have it (any more)', () => {
        expect(openAtTarget({ packageId: 'Gone' }, { installed: [pkg('Serilog')], updates: [], fresh: true }))
            .toEqual({ tab: 'installed' });
    });
});
