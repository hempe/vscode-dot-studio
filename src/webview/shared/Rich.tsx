import React from 'react';

/** Text with `backticked` parts shown as code */
export const Rich: React.FC<{ text: string }> = ({ text }) => (
    <>{text.split('`').map((part, index) => index % 2 === 1 ? <code key={index}>{part}</code> : part)}</>
);
