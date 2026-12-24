import React from 'react';
import { Checkbox } from './Checkbox';

interface LabelledCheckboxProps {
    checked: boolean;
    onChange(checked: boolean): void;
    disabled?: boolean;
    children: React.ReactNode;
}

/** A checkbox with its text, which toggles it too (one label: a screen reader reads the text as the checkbox's name) */
export const LabelledCheckbox: React.FC<LabelledCheckboxProps> = ({ checked, onChange, disabled, children }) => (
    <Checkbox checked={checked} onChange={onChange} disabled={disabled}>{children}</Checkbox>
);
