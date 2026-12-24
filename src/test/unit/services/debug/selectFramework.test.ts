const mockInfo = vi.fn();
const mockQuickPick = vi.fn();
vi.mock('vscode', () => ({
    window: {
        showInformationMessage: (...args: unknown[]) => mockInfo(...args),
        showQuickPick: (...args: unknown[]) => mockQuickPick(...args),
    },
}), { virtual: true });
let mockSolution: object | undefined;
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => mockSolution } }));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { selectFramework } from '../../../../services/debug/selectFramework';
import type { FrameworkOption } from '../../../../types/framework';

describe('Select Framework (#86)', () => {
    const auto: FrameworkOption = { label: 'Auto', description: '', detail: '', isSupported: true, value: undefined };
    const net10: FrameworkOption = { label: 'net10.0', description: '.NET 10', detail: '', isSupported: true, value: 'net10.0' };
    const service = (options: FrameworkOption[], active?: string) => ({
        getFrameworkOptions: vi.fn(() => options),
        getActiveFramework: vi.fn(() => active),
        setActiveFramework: vi.fn(async (_framework?: string) => undefined),
    });
    beforeEach(() => { mockInfo.mockReset(); mockQuickPick.mockReset(); mockSolution = {}; });

    it('without a solution says so instead of an empty pick', async () => {
        mockSolution = undefined;
        const frameworks = service([]);
        await selectFramework(frameworks);
        expect(mockInfo).toHaveBeenCalledWith('Open a solution first.');
        expect(mockQuickPick).not.toHaveBeenCalled();
        expect(frameworks.setActiveFramework).not.toHaveBeenCalled();
    });

    it('with a solution whose projects name no target framework says so instead of an empty pick', async () => {
        const frameworks = service([]);
        await selectFramework(frameworks);
        expect(mockInfo).toHaveBeenCalledWith('No project in this solution specifies a target framework.');
        expect(mockQuickPick).not.toHaveBeenCalled();
    });

    it('otherwise picks among the frameworks and sets the chosen one', async () => {
        const frameworks = service([auto, net10], 'net10.0');
        mockQuickPick.mockImplementation(async (items: { label: string }[]) => items[1]);
        await selectFramework(frameworks);
        expect(mockInfo).not.toHaveBeenCalled();
        const [items] = mockQuickPick.mock.calls[0] as [{ label: string; picked: boolean }[]];
        expect(items.map(item => [item.label, item.picked])).toEqual([['Auto', false], ['net10.0', true]]);
        expect(frameworks.setActiveFramework).toHaveBeenCalledWith('net10.0');
    });

    it('a dismissed pick changes nothing', async () => {
        const frameworks = service([auto, net10]);
        mockQuickPick.mockResolvedValue(undefined);
        await selectFramework(frameworks);
        expect(frameworks.setActiveFramework).not.toHaveBeenCalled();
    });
});
