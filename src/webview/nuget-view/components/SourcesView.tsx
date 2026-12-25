import React, { useEffect, useState } from 'react';
import { Button, TextField } from 'vscrui';
import { Checkbox } from './Checkbox';
import { Select } from '../../shared/Select';
import { ManagedSource } from '../../../types/nuget';
import { t } from '../../shared/i18n';

interface SourcesViewProps {
    sources: readonly ManagedSource[] | undefined;
    error?: string;
    onAdd(name: string, url: string, location: 'user' | 'solution'): void;
    onRemove(name: string): void;
    onSetEnabled(name: string, enabled: boolean): void;
    /** Browse...: the host opens a folder picker and answers with `pickedFolder` */
    onPickFolder(): void;
    /** Move Passwords to Secret Storage...: the host asks which clear-text passwords of the NuGet.Configs move (#160) */
    onMoveTokens(): void;
    pickedFolder?: { path: string };
}

const fileName = (file: string) => file.split(/[\\/]/).slice(-2).join('/');

/** The Sources tab (setting `shinobi.nuget.packageSources`): the feeds of the NuGet.Config files, add, remove, enable, disable */
export const SourcesView: React.FC<SourcesViewProps> = ({ sources, error, onAdd, onRemove, onSetEnabled, onPickFolder, onMoveTokens, pickedFolder }) => {
    const [name, setName] = useState('');
    const [url, setUrl] = useState('');
    const [location, setLocation] = useState<'user' | 'solution'>('user');

    // A local folder as a source, as Visual Studio's ... button next to Source picks one
    useEffect(() => {
        if (pickedFolder) {
            setUrl(pickedFolder.path);
        }
    }, [pickedFolder]);

    const add = () => {
        onAdd(name, url, location);
        setName('');
        setUrl('');
    };

    return (
        <div style={{ padding: '12px 4px', maxWidth: 900 }}>
            {error && <div role="alert" style={{ marginBottom: 8, color: 'var(--vscode-errorForeground)' }}>{error}</div>}
            {sources === undefined ? <div>{t('Loading package sources...')}</div> : (
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                        <tr style={{ textAlign: 'left', color: 'var(--vscode-descriptionForeground)' }}>
                            <th style={{ width: 28 }} />
                            <th>{t('Name')}</th>
                            <th>{t('Source')}</th>
                            <th>{t('Defined in')}</th>
                            <th style={{ width: 80 }} />
                        </tr>
                    </thead>
                    <tbody>
                        {sources.map(source => (
                            <tr key={source.name} style={{ borderTop: '1px solid var(--vscode-panel-border)', opacity: source.enabled ? 1 : 0.6 }}>
                                <td><Checkbox checked={source.enabled} aria-label={source.name} onChange={enabled => onSetEnabled(source.name, enabled)} /></td>
                                <td style={{ padding: '4px 8px 4px 0' }}>{source.name}</td>
                                <td style={{ padding: '4px 8px 4px 0', wordBreak: 'break-all' }}>{source.url}</td>
                                <td style={{ padding: '4px 8px 4px 0', color: 'var(--vscode-descriptionForeground)' }} title={source.file}>
                                    {source.file ? fileName(source.file) : t('machine-wide or unknown')}
                                </td>
                                <td><Button appearance="secondary" onClick={() => onRemove(source.name)}>{t('Remove')}</Button></td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            <div style={{ marginTop: 16, fontWeight: 'bold' }}>{t('Add a package source')}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <TextField value={name} onChange={setName} placeholder={t('Name')} style={{ width: 160 }} />
                <TextField value={url} onChange={setUrl} placeholder={t('https://.../index.json or a folder')} style={{ flex: 1, minWidth: 240 }} />
                <Button appearance="secondary" onClick={onPickFolder}>{t('Browse...')}</Button>
                <Select aria-label={t('Where to save the source')} value={location} onChange={value => setLocation(value === 'solution' ? 'solution' : 'user')}
                    options={[{ value: 'user', label: t('Your NuGet.Config') }, { value: 'solution', label: t("The solution's nuget.config") }]} />
                <Button onClick={add} disabled={!name.trim() || !url.trim()}>{t('Add')}</Button>
            </div>
            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--vscode-descriptionForeground)' }}>
                {t('Disabling a source writes to the config file that defines it. Credentials: use the token prompt when a feed asks for them; the token is kept in VS Code\'s Secret Storage, not in NuGet.Config.')}
            </div>
            <div style={{ marginTop: 8 }}>
                <Button appearance="secondary" onClick={onMoveTokens}>{t('Move Passwords to Secret Storage...')}</Button>
            </div>
        </div>
    );
};
