import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { SolutionService } from '../solution/solutionService';
import type { FrameworkDropdownService } from './frameworkDropdownService';

export async function selectFramework(frameworkDropdownService: FrameworkDropdownService): Promise<void> {
    if (!SolutionService.getActiveSolution()) {
        void vscode.window.showInformationMessage(t('Open a solution first.'));
        return;
    }

    const frameworkOptions = frameworkDropdownService.getFrameworkOptions();
    if (frameworkOptions.length === 0) {
        void vscode.window.showInformationMessage(t('No project in this solution specifies a target framework.'));
        return;
    }

    const currentFramework = frameworkDropdownService.getActiveFramework();

    const quickPickItems = frameworkOptions.map(option => ({
        label: option.label,
        description: option.description,
        detail: option.detail,
        picked: option.value === currentFramework || (!currentFramework && option.value === undefined)
    }));

    const selection = await vscode.window.showQuickPick(quickPickItems, {
        placeHolder: t('Select target framework')
    });

    if (selection) {
        const selectedOption = frameworkOptions.find(option => option.label === selection.label);
        await frameworkDropdownService.setActiveFramework(selectedOption?.value);
    }
}
