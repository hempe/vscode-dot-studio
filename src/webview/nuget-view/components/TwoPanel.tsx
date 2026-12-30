import React, { useLayoutEffect, useRef } from 'react';
import { t } from '../../shared/i18n';

interface TwoPanelProps<T> {
    /** The package list (with its keyboard handling) */
    left: React.ReactNode;
    onKeyDown?: (event: React.KeyboardEvent) => void;
    /** The selected package: its details (what `children` makes of it) show, else a hint */
    selection: T | null;
    children: (selection: T) => React.ReactNode;
}

/** The list on the left and the details of the selected package on the right, as in every tab of the manager */
export function TwoPanel<T>({ left, onKeyDown, selection, children }: TwoPanelProps<T>) {
    // The list keeps the focus while Up and Down move the selection: the selected row is its active descendant, so a screen reader
    // reads it (the rows are in the list boxes of PackageList, one per section)
    const list = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const selected = list.current?.querySelector<HTMLElement>('[role=option][aria-selected=true]');
        if (selected?.id) {
            list.current?.setAttribute('aria-activedescendant', selected.id);
        } else {
            list.current?.removeAttribute('aria-activedescendant');
        }
    });
    return (
        // minWidth 0 on the row and both columns: a long unbroken word (a commit URL in a description, an author) must not widen the
        // list beyond its 40% and push the details out of view (#111)
        <div style={{
            display: 'flex',
            minHeight: 0,
            minWidth: 0,
            flex: 1,
            border: '1px solid var(--vscode-panel-border)',
            borderTop: 'none'
        }}>
            <div
                style={{
                    width: '40%',
                    minWidth: 0,
                    borderRight: '1px solid var(--vscode-panel-border)',
                    overflow: 'auto',
                    overscrollBehavior: 'contain',
                    maxHeight: '100%'
                }}
                ref={list}
                role="group"
                aria-label={t('Packages')}
                tabIndex={0}
                onKeyDown={onKeyDown}
            >
                {left}
            </div>
            <div style={{ flex: 1, minWidth: 0, padding: '16px', overflow: 'auto' }}>
                {selection ? <div>{children(selection)}</div> : (
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        height: '100%',
                        color: 'var(--vscode-descriptionForeground)',
                        fontStyle: 'italic'
                    }}>
                        {t('Select a package to view details')}
                    </div>
                )}
            </div>
        </div>
    );
}
