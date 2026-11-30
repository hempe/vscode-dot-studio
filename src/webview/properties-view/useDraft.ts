import type React from 'react';
import { useEffect, useRef, useState } from 'react';

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * What a text field shows while it is edited: written on blur (and on Enter unless multiline) when it changed, once
 * (Enter then blur sends one request); Escape puts the value back. A new value from the extension replaces the draft
 * unless the user is typing in the field. `refusal` is the answer to a refused write of this field: sending the same
 * value again is allowed then (the request was not written, so it is not a repeat).
 */
export function useDraft(value: string, onCommit: (draft: string) => void, multiline = false, refusal?: string) {
    const [draft, setDraft] = useState(value);
    const focused = useRef(false);
    const edited = useRef(false);
    const lastSent = useRef<string | undefined>(undefined);

    useEffect(() => {
        lastSent.current = undefined;
        if (!focused.current || !edited.current) {
            setDraft(value);
            edited.current = false;
        }
    }, [value]);

    useEffect(() => {
        if (refusal !== undefined) {
            lastSent.current = undefined;
        }
    }, [refusal]);

    const commit = () => {
        if (!edited.current || draft === value || draft === lastSent.current) {
            return;
        }
        lastSent.current = draft;
        onCommit(draft);
    };
    const reset = () => {
        setDraft(value);
        edited.current = false;
        lastSent.current = undefined;
    };

    return {
        value: draft,
        onChange: (e: React.ChangeEvent<Field>) => { edited.current = true; setDraft(e.target.value); },
        onFocus: () => { focused.current = true; },
        onBlur: () => { focused.current = false; commit(); },
        onKeyDown: (e: React.KeyboardEvent<Field>) => {
            if (e.key === 'Enter' && !multiline) {
                commit();
            } else if (e.key === 'Escape') {
                reset();
            }
        },
    };
}
