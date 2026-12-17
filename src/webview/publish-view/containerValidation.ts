import type { ContainerSettings } from '../../types/publish';
import { t } from '../shared/i18n';

export type ContainerField = 'registry' | 'repository' | 'tag' | 'archiveOutputPath';

/** One path segment of an image name, as the registry (and the SDK) accept it: lowercase letters and digits, single separators */
const REPOSITORY = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*$/;
const TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
/** host[:port], no scheme or path */
const REGISTRY = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?(?::\d{1,5})?$/;

/** What is wrong with the container settings, per field; empty when they can be saved */
export function containerProblems(settings: ContainerSettings): Partial<Record<ContainerField, string>> {
    const problems: Partial<Record<ContainerField, string>> = {};
    const registry = settings.registry.trim();
    if (registry && !settings.archiveOutputPath && !REGISTRY.test(registry)) {
        problems.registry = t('Enter the host of the registry, like registry.example.com or localhost:5000, without https:// or a path');
    }
    const repository = settings.repository?.trim();
    if (repository && !REPOSITORY.test(repository)) {
        problems.repository = t('Lowercase letters, digits and . _ - between them; / separates parts (team/shop-web)');
    }
    const tags = settings.tag.split(';').map(tag => tag.trim()).filter(Boolean);
    if (!tags.length) {
        problems.tag = t('Enter a tag, like latest or 1.0.0');
    } else if (!tags.every(tag => TAG.test(tag))) {
        problems.tag = t('A tag has letters, digits, _ . and - (not first), up to 128 characters; separate several with ;');
    }
    if (settings.archiveOutputPath !== undefined && !settings.archiveOutputPath.trim()) {
        problems.archiveOutputPath = t('Enter a folder or a .tar.gz file');
    }
    return problems;
}
