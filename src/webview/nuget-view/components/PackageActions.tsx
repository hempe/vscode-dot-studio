import React from 'react';
import { LocalNuGetPackage, ProjectInfo } from '../../../types/nuget';
import { Button, Dropdown } from 'vscrui';
import { logger } from '../../shared/logger';
import { t } from '../../shared/i18n';
import { installAction, installTargets, uninstallTargets } from '../versionLabels';

const log = logger('PackageActions');

interface PackageActionsProps {
    selectedPackage: LocalNuGetPackage;
    selectedVersion: string | null;
    selectedProjects: Set<string>;
    initializing: boolean;
    loading?: boolean;
    onVersionChange: (version: string | any) => void;
    onInstallUpdate: (packageData: LocalNuGetPackage, projects: string[], version: string) => void;
    onUninstall: (packageData: LocalNuGetPackage, projects: string[]) => void;
    getVersionOptions: (pkg: LocalNuGetPackage) => Array<{ value: string; label: string }>;
    /** The projects with their packages: Install or Update (#125) */
    projects?: readonly ProjectInfo[] | null;
    totalProjects?: number; // To determine if we should show "from selected projects" text
    /** False for transitive packages: only the package that brings them in can be removed */
    canUninstall?: boolean;
    /** Central Package Management: a VersionOverride in the selected projects instead of a new central version */
    onSetForProjectOnly?: (packageData: LocalNuGetPackage, projects: string[], version: string) => void;
}

export const PackageActions: React.FC<PackageActionsProps> = ({
    selectedPackage,
    selectedVersion,
    selectedProjects,
    initializing,
    loading = false,
    onVersionChange,
    onInstallUpdate,
    onUninstall,
    getVersionOptions,
    projects,
    totalProjects = 1,
    canUninstall = true,
    onSetForProjectOnly
}) => {
    const version = selectedVersion || selectedPackage.currentVersion;
    const action = installAction(selectedPackage, projects, selectedProjects, version);
    // As in Visual Studio (#150): Install leaves out the projects that have this version, Uninstall is for those with the package
    const toInstall = installTargets(selectedPackage, projects, selectedProjects, version);
    const toUninstall = uninstallTargets(selectedPackage, projects, selectedProjects);
    return (
        <div style={{
            background: 'var(--vscode-panel-background)',
            border: '1px solid var(--vscode-panel-border)',
            borderRadius: '4px',
            padding: '8px 16px',
            marginBottom: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
        }}>
            {/* Installed Section */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
            }}>
                <div style={{
                    fontSize: '14px',
                    whiteSpace: 'nowrap',
                    flex: 1,
                }}>
                    {t('Version:')}
                </div>
                <Dropdown
                    value={selectedVersion || selectedPackage.currentVersion}
                    onChange={onVersionChange}
                    options={getVersionOptions(selectedPackage)}
                    disabled={initializing || loading}
                    style={{ flex: 1, maxWidth: '200px' }}
                />
                <Button
                    style={{ width: '120px', justifyContent: 'center' }}
                    appearance="primary"
                    disabled={toInstall.length === 0 || initializing || loading || action.disabled}
                    onClick={() => {
                        if (!initializing && !loading && !action.disabled && toInstall.length > 0) {
                            const projectsList = toInstall;
                            const versionToInstall = version;
                            log.debug('Install/Update action:', {
                                package: selectedPackage.id,
                                version: versionToInstall,
                                projects: projectsList
                            });
                            onInstallUpdate(selectedPackage, projectsList, versionToInstall);
                        }
                    }}
                >
                    {action.update ? (loading ? t('Updating...') : t('Update')) : (loading ? t('Installing...') : t('Install'))}
                </Button>
            </div>

            {/* Central Package Management: the version for the selected projects only (VersionOverride) */}
            {onSetForProjectOnly && <div style={{
                display: 'flex',
                justifyContent: 'flex-end',
                alignItems: 'center',
                gap: '8px',
            }}>
                <Button
                    style={{ justifyContent: 'center' }}
                    appearance="secondary"
                    disabled={selectedProjects.size === 0 || initializing || loading}
                    onClick={() => {
                        if (!initializing && !loading) {
                            onSetForProjectOnly(selectedPackage, Array.from(selectedProjects), selectedVersion || selectedPackage.currentVersion);
                        }
                    }}
                >
                    {selectedProjects.size > 1 ? t('Set for Selected Projects Only') : t('Set for This Project Only')}
                </Button>
            </div>}

            {/* Uninstall Section */}
            {canUninstall && <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
            }}>
                <div style={{
                    fontSize: '14px',
                    flex: 1,
                }}>
                    {totalProjects > 1 ? t('Remove package from selected projects:') : ''}
                </div>
                <Button
                    style={{ width: '120px', justifyContent: 'center' }}
                    appearance="secondary"
                    disabled={toUninstall.length === 0 || initializing || loading}
                    onClick={() => {
                        if (!initializing && !loading && toUninstall.length > 0) {
                            const projectsList = toUninstall;
                            log.debug('Uninstall action:', {
                                package: selectedPackage.id,
                                projects: projectsList
                            });
                            onUninstall(selectedPackage, projectsList);
                        }
                    }}
                >
                    {loading ? t('Uninstalling...') : t('Uninstall')}
                </Button>
            </div>}
        </div>
    );
};