import * as vscode from 'vscode';
import { SolutionService } from '../solution/solutionService';
import type { FrameworkDropdownService } from './frameworkDropdownService';
import { t } from '../../core/i18n';

/**
 * "Select Framework": a pick of the solution's target frameworks. Without a solution, or when no project names a target framework,
 * it says so instead of opening an empty pick (#86)
 */
export async function selectFramework(
    frameworks: Pick<FrameworkDropdownService, 'getFrameworkOptions' | 'getActiveFramework' | 'setActiveFramework'>
): Promise<void> {
    if (!SolutionService.getActiveSolution()) {
        void vscode.window.showInformationMessage(t('Open a solution first.'));
        return;
    }
    const options = frameworks.getFrameworkOptions();
    if (options.length === 0) {
        void vscode.window.showInformationMessage(t('No project in this solution specifies a target framework.'));
        return;
    }
    const current = frameworks.getActiveFramework();
    const items = options.map(option => ({
        label: option.label,
        description: option.description,
        detail: option.detail,
        picked: option.value === current,
    }));
    const selection = await vscode.window.showQuickPick(items, { placeHolder: t('Select target framework') });
    if (selection) {
        await frameworks.setActiveFramework(options.find(option => option.label === selection.label)?.value);
    }
}
