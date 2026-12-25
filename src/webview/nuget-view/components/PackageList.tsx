import React from 'react';
import { LoadingMessage } from '../../shared/LoadingBar';
import { ensureArray, formatAuthors } from '../shared';
import { LocalNuGetPackage, PackageAdvisory } from '../../../types/nuget';
import { Checkbox } from './Checkbox';
import { VersionUtils } from '../../../services/shared/versionUtils';
import { isGlobal, versionLabel } from '../versionLabels';
import { advisoryBadges } from '../advisoryView';
import { t } from '../../shared/i18n';
import type { UpdateSize } from '../../../types/updateSize';

/** How the Updates tab names an update's size (#171): the word always, the colour only adds to it (never colour alone) */
const sizeBadges: Record<UpdateSize, { text: () => string; title: () => string; colour: string }> = {
    patch: { text: () => t('Patch'), title: () => t('Patch update: bug fixes'), colour: 'var(--vscode-charts-green)' },
    minor: { text: () => t('Minor'), title: () => t('Minor update: new features'), colour: 'var(--vscode-charts-yellow)' },
    major: { text: () => t('Major'), title: () => t('Major update: may have breaking changes'), colour: 'var(--vscode-charts-red)' },
};



interface PackageListProps {
    packages: LocalNuGetPackage[];
    loading?: boolean;
    includePrerelease: boolean;
    emptyMessage: string;
    loadingMessage?: string;
    searchTerm?: string;
    hasSearched?: boolean;
    selectedIndex: number;
    selectedPackage: LocalNuGetPackage | null;
    selectedItemRef: React.RefObject<HTMLDivElement | null>;
    onPackageSelect: (pkg: LocalNuGetPackage, index: number) => void;
    getPackageIconUrl: (pkg: LocalNuGetPackage) => string;
    showUpdateInfo?: boolean; // For Updates tab to show version changes
    getVersionChangeText?: (pkg: LocalNuGetPackage) => string;
    /** The size of the row's update (patch, minor, major): a labelled badge after the version change */
    getUpdateSize?: (pkg: LocalNuGetPackage) => UpdateSize | undefined;
    title: string;
    showCheckboxes?: boolean; // For Updates tab to show checkboxes
    onPackageToggle?: (pkg: LocalNuGetPackage, checked: boolean) => void;
    /** What is known about the installed version (vulnerabilities, deprecation): shown as labels after the name */
    getAdvisory?: (pkg: LocalNuGetPackage) => PackageAdvisory | undefined;
    /** Small note under the name, e.g. what brings in a transitive package */
    getNote?: (pkg: LocalNuGetPackage) => string | undefined;
    /** Collapsible section: only the title shows while collapsed */
    collapsed?: boolean;
    onToggleCollapsed?: () => void;
    /** Position of the first package in the keyboard navigation of the whole tab */
    indexOffset?: number;
    /** The row's React key, when id and version are not unique (a .NET tool installed for the repository and globally) */
    getKey?: (pkg: LocalNuGetPackage) => string;
    /** `data-vscode-context` of a row: its native context menu (Block Updates / Allow Updates) */
    getRowContext?: (pkg: LocalNuGetPackage) => string | undefined;
    /** The package's updates are blocked (an exact version): a lock after the name */
    isBlocked?: (pkg: LocalNuGetPackage) => boolean;
    /** Package Source Mapping maps no source to the package (restore fails with NU1100): a warning label after the name (#92) */
    isUnmapped?: (pkg: LocalNuGetPackage) => boolean;
}

export const PackageList: React.FC<PackageListProps> = ({
    packages,
    loading = false,
    includePrerelease = false,
    emptyMessage,
    loadingMessage = t("Loading packages..."),
    searchTerm = '',
    hasSearched = false,
    selectedIndex,
    selectedPackage,
    selectedItemRef,
    onPackageSelect,
    getPackageIconUrl,
    showUpdateInfo = false,
    showCheckboxes = false,
    onPackageToggle,
    getVersionChangeText,
    getUpdateSize,
    title,
    getNote,
    getAdvisory,
    collapsed,
    onToggleCollapsed,
    indexOffset = 0,
    getKey = pkg => `${pkg.id}-${pkg.currentVersion}`,
    getRowContext,
    isBlocked,
    isUnmapped
}) => {
    // Icons that did not load show the package emoji instead (React owns the element, so no innerHTML)
    const [brokenIcons, setBrokenIcons] = React.useState<ReadonlySet<string>>(new Set());
    const listId = React.useId();
    const uniquePackages = ensureArray(packages);
    // Helper function to determine if a version is prerelease using semver
    const includePrereleaseFn = (includePrerelease: boolean): (versions: string) => boolean => VersionUtils.includePrerelease(includePrerelease);
    const compare = (a: string, b: string): number => VersionUtils.compare(a, b);

    return (
        <>
            <div
                style={{
                    padding: '8px 12px',
                    background: 'var(--vscode-panel-background)',
                    borderBottom: '1px solid var(--vscode-panel-border)',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: onToggleCollapsed ? 'pointer' : undefined,
                    userSelect: onToggleCollapsed ? 'none' : undefined
                }}
                onClick={onToggleCollapsed}
                role={onToggleCollapsed ? 'button' : undefined}
                aria-expanded={onToggleCollapsed ? !collapsed : undefined}
                // a section that opens and closes (Transitive packages) is reached with Tab and opened with Enter or Space
                tabIndex={onToggleCollapsed ? 0 : undefined}
                onKeyDown={onToggleCollapsed ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onToggleCollapsed(); } } : undefined}
            >
                {onToggleCollapsed && (collapsed ? '▸ ' : '▾ ')}{title} ({uniquePackages.length})
            </div>

            {collapsed ? null : packages.length === 0 ? (
                <LoadingMessage
                    loading={loading}
                    message={loadingMessage}
                    emptyMessage={emptyMessage}
                    searchTerm={hasSearched ? searchTerm.trim() : ''}
                    hasResults={false}
                />
            ) : (
                // The rows are a list box (named by the section); the panel around them keeps the focus and names the selected row as its
                // active descendant (TwoPanel)
                <div role="listbox" aria-label={title}>
                {uniquePackages.map((pkg, index) => (
                    <div
                        key={getKey(pkg)}
                        id={`${listId}-${index}`}
                        ref={selectedIndex === index + indexOffset ? selectedItemRef : null}
                        role="option"
                        aria-selected={selectedIndex === index + indexOffset}
                        data-vscode-context={getRowContext?.(pkg)}
                        style={{
                            padding: '12px',
                            borderBottom: '1px solid var(--vscode-panel-border)',
                            cursor: 'pointer',
                            background: selectedIndex === index + indexOffset
                                ? 'var(--vscode-list-activeSelectionBackground)'
                                : selectedPackage?.id === pkg.id
                                    ? 'var(--vscode-list-hoverBackground)'
                                    : 'transparent',
                            // all text of the selected row in the selection's text colour, as VS Code's lists have it
                            color: selectedIndex === index + indexOffset ? 'var(--vscode-list-activeSelectionForeground)' : undefined
                        }}
                        onClick={() => onPackageSelect(pkg, index + indexOffset)}
                    >
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                            {/* Checkbox for Updates tab */}
                            {showCheckboxes && (
                                <div style={{ paddingTop: '2px' }}>
                                    <Checkbox
                                        checked={pkg.selected || false}
                                        onChange={(checked) => onPackageToggle?.(pkg, checked)}
                                        aria-label={pkg.id}
                                        // not a Tab stop of its own: the list is one, Space ticks the selected row (#202)
                                        tabIndex={-1}
                                        onClick={(e) => e.stopPropagation()} // Prevent triggering package selection
                                    />
                                </div>
                            )}

                            {/* Package Icon */}
                            <div style={{
                                width: '24px',
                                height: '24px',
                                background: (!brokenIcons.has(pkg.id) && getPackageIconUrl(pkg)) ? 'transparent' : 'var(--vscode-button-background)',
                                borderRadius: '2px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '12px',
                                color: 'var(--vscode-button-foreground)',
                                flexShrink: 0,
                                overflow: 'hidden'
                            }}>
                                {(() => {
                                    const iconUrl = brokenIcons.has(pkg.id) ? '' : getPackageIconUrl(pkg);
                                    return iconUrl ? (
                                        <img
                                            src={iconUrl}
                                            alt={t('{0} icon', pkg.id)}
                                            style={{
                                                width: '20px',
                                                height: '20px',
                                                objectFit: 'contain'
                                            }}
                                            onError={() => setBrokenIcons(prev => new Set(prev).add(pkg.id))}
                                        />
                                    ) : (
                                        '📦'
                                    );
                                })()}
                            </div>

                            {/* Package Details */}
                            {/* In a narrow list the version moves below the text (it kept its width and left the text a column of
                                13 px, out of which the description ran) */}
                            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'row', flexWrap: 'wrap' }}>
                                {/* Top row: Package name with authors and version */}
                                <div style={{ flexGrow: 1, flexShrink: 1, flexBasis: '6em', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                                    <div style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'flex-start',
                                        marginBottom: '2px'
                                    }}>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <span style={{
                                                fontWeight: 500,
                                                fontSize: '13px',
                                                overflowWrap: 'anywhere',
                                                color: selectedIndex === index + indexOffset ? 'inherit' : 'var(--vscode-foreground)'
                                            }}>
                                                {pkg.id}
                                            </span>
                                            {isBlocked?.(pkg) && (
                                                <span
                                                    className="codicon codicon-lock"
                                                    role="img"
                                                    title={t('Updates blocked: the project writes the exact version {0}', pkg.currentVersion)}
                                                    aria-label={t('Updates blocked')}
                                                    style={{ marginLeft: '6px', fontSize: '12px', verticalAlign: 'middle', color: selectedIndex === index + indexOffset ? 'inherit' : 'var(--vscode-descriptionForeground)' }}
                                                />
                                            )}
                                            {isGlobal(pkg, pkg.projects) && (
                                                <span
                                                    title={t('GlobalPackageReference: every project gets it')}
                                                    style={{
                                                        marginLeft: '6px',
                                                        padding: '0 4px',
                                                        borderRadius: '2px',
                                                        // seen as a frame in forced colours (#94), where the background goes
                                                        border: '1px solid transparent',
                                                        fontSize: '10px',
                                                        background: 'var(--vscode-badge-background)',
                                                        color: 'var(--vscode-badge-foreground)'
                                                    }}
                                                >
                                                    {t('global')}
                                                </span>
                                            )}
                                            {isUnmapped?.(pkg) && (
                                                <span
                                                    data-unmapped
                                                    title={t('Package source mapping: no source is mapped for this package, so restore cannot find it (NU1100). Add a pattern for it to a packageSource in NuGet.Config.')}
                                                    style={{
                                                        marginLeft: '6px',
                                                        padding: '0 4px',
                                                        borderRadius: '2px',
                                                        // seen as a frame in forced colours (#94), where the background goes
                                                        border: '1px solid transparent',
                                                        fontSize: '10px',
                                                        // the deprecated label's colours: black on the warning's yellow in every theme
                                                        background: 'var(--vscode-editorWarning-foreground)',
                                                        color: '#000'
                                                    }}
                                                >
                                                    {t('no source')}
                                                </span>
                                            )}
                                            {advisoryBadges(getAdvisory?.(pkg)).map(badge => (
                                                <span
                                                    key={badge.kind}
                                                    title={badge.title}
                                                    style={{
                                                        marginLeft: '6px',
                                                        padding: '0 4px',
                                                        borderRadius: '2px',
                                                        // seen as a frame in forced colours (#94), where the background goes
                                                        border: '1px solid transparent',
                                                        fontSize: '10px',
                                                        background: badge.kind === 'vulnerable' ? 'var(--vscode-errorForeground)' : 'var(--vscode-editorWarning-foreground)',
                                                        // black on the warning's yellow in every theme (the editor's background, white in a
                                                        // light theme, was too faint on it)
                                                        color: badge.kind === 'vulnerable' ? 'var(--vscode-editor-background)' : '#000'
                                                    }}
                                                >
                                                    {badge.text}
                                                </span>
                                            ))}
                                            {!!pkg.authors?.length && (
                                                <span style={{
                                                    fontWeight: 'normal',
                                                    fontSize: '12px',
                                                    color: selectedIndex === index + indexOffset ? 'inherit' : 'var(--vscode-descriptionForeground)',
                                                    marginLeft: '8px',
                                                    overflowWrap: 'anywhere'
                                                }}>
                                                    {t('by {0}', formatAuthors(pkg.authors))}
                                                </span>
                                            )}
                                        </div>

                                    </div>
                                    {/* Show update info for Updates tab */}
                                    {showUpdateInfo && getVersionChangeText && (
                                        <div style={{
                                            fontSize: '11px',
                                            color: 'var(--vscode-charts-blue)',
                                            marginBottom: '4px',
                                            fontWeight: 500
                                        }}>
                                            {getVersionChangeText(pkg)}
                                            {(() => {
                                                const size = getUpdateSize?.(pkg);
                                                const badge = size && sizeBadges[size];
                                                return badge && (
                                                    <span
                                                        className={`nuget-update-size nuget-update-${size}`}
                                                        title={badge.title()}
                                                        style={{
                                                            marginLeft: '8px',
                                                            padding: '0 4px',
                                                            borderRadius: '2px',
                                                            border: `1px solid ${badge.colour}`,
                                                            fontWeight: 'normal',
                                                            color: selectedIndex === index + indexOffset ? 'inherit' : 'var(--vscode-foreground)',
                                                        }}
                                                    >
                                                        <span aria-hidden="true" style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', marginRight: '4px', background: badge.colour, verticalAlign: 'middle' }} />
                                                        {badge.text()}
                                                    </span>
                                                );
                                            })()}
                                        </div>
                                    )}

                                    {getNote?.(pkg) && (
                                        <div style={{
                                            fontSize: '11px',
                                            color: selectedIndex === index + indexOffset ? 'inherit' : 'var(--vscode-descriptionForeground)',
                                            fontStyle: 'italic',
                                            marginBottom: '2px'
                                        }}>
                                            {getNote(pkg)}
                                        </div>
                                    )}

                                    {/* Package description */}
                                    {pkg.description && (
                                        <div style={{
                                            fontSize: '11px',
                                            color: selectedIndex === index + indexOffset ? 'inherit' : 'var(--vscode-descriptionForeground)',
                                            lineHeight: '1.3',
                                            display: '-webkit-box',
                                            WebkitLineClamp: 2,
                                            WebkitBoxOrient: 'vertical',
                                            overflow: 'hidden',
                                            overflowWrap: 'anywhere'
                                        }}>
                                            {pkg.description}
                                        </div>
                                    )}
                                </div>
                                {/* Version in top right */}
                                <div style={{
                                    flexShrink: 0,
                                    // right-aligned also on a line of its own
                                    marginLeft: 'auto',
                                    paddingLeft: '8px',
                                    textAlign: 'right'
                                }}>
                                    <div style={{
                                        fontSize: '13px',
                                        fontWeight: 500,
                                        color: selectedIndex === index + indexOffset ? 'inherit' : 'var(--vscode-foreground)'
                                    }}>
                                        v{pkg.versions?.filter(includePrereleaseFn(includePrerelease))
                                            .sort(compare)[0] || pkg.currentVersion}
                                    </div>
                                    {/* Max installed version - only show if different from current and package has projects */}
                                    {pkg.projects && pkg.projects.length > 0 && (() => {
                                        // The highest installed version across all projects, with its source (override, global)
                                        const installed = pkg.projects
                                            .map(p => p.packages?.find(installedPkg => installedPkg.id.toLowerCase() === pkg.id.toLowerCase()))
                                            .filter((installedPkg): installedPkg is NonNullable<typeof installedPkg> => !!installedPkg);
                                        if (installed.length > 0) {
                                            const known = installed.filter(installedPkg => installedPkg.currentVersion);
                                            const maxInstalled = known.sort((a, b) => compare(a.currentVersion, b.currentVersion))[0] ?? installed[0];

                                            // Always show the max installed version when package is installed
                                            return (
                                                <div style={{
                                                    fontSize: '11px',
                                                    color: selectedIndex === index + indexOffset ? 'inherit' : 'var(--vscode-descriptionForeground)',
                                                    marginTop: '1px'
                                                }}>
                                                    {versionLabel(maxInstalled)}
                                                </div>
                                            );
                                        }
                                        return null;
                                    })()}
                                </div>
                            </div>
                        </div>
                    </div>
                ))}
                </div>
            )}
        </>
    );
};