import React from 'react';

interface CheckboxProps {
    checked: boolean;
    onChange?(checked: boolean): void;
    disabled?: boolean;
    /** The checkbox's name when it has no text beside it (a package's row, a project, a source) */
    'aria-label'?: string;
    onClick?(event: React.MouseEvent): void;
    /** -1 in a list that is one Tab stop (the package rows: Space ticks the selected row's) */
    tabIndex?: number;
    children?: React.ReactNode;
}

/**
 * VS Code's checkbox (the look of vscrui's): a native checkbox, invisible, under a drawn box, with its text in the same label. Ours and
 * not vscrui's (#94): a checkbox without text gets a name (vscrui put an aria-label on its label, not on the checkbox, so a screen
 * reader read "checkbox" alone), and the keyboard focus is drawn around the box (vscrui showed none: the focused input is invisible).
 */
export const Checkbox: React.FC<CheckboxProps> = ({ checked, onChange, disabled, onClick, tabIndex, children, ...rest }) => (
    <label className={`checkbox${disabled ? ' disabled' : ''}`} onClick={onClick}>
        <input type="checkbox" checked={checked} disabled={disabled} tabIndex={tabIndex} aria-label={rest['aria-label']} onChange={e => onChange?.(e.target.checked)} />
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill={checked ? 'currentColor' : 'transparent'}>
            <path fillRule="evenodd" clipRule="evenodd" d="M14.431 3.323l-8.47 10-.79-.036-3.35-4.77.818-.574 2.978 4.24 8.051-9.506.764.646z" />
        </svg>
        {children !== undefined && <span className="checkbox-label">{children}</span>}
    </label>
);
