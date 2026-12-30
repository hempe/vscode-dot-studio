// A webview's typed listener for the extension's messages: each message goes to the handler of its type
import { describe, expect, it, vi } from "vitest";

import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { useHostMessages } from '../../../../webview/shared/useHostMessages';

type Message =
    | { readonly type: 'count'; readonly payload: { readonly by: number } }
    | { readonly type: 'reset' };

const post = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });

describe('useHostMessages', () => {
    it('hands each message to the handler of its type', () => {
        const count = vi.fn();
        const reset = vi.fn();
        renderHook(() => useHostMessages<Message>({ count, reset }));

        post({ type: 'count', payload: { by: 2 } });
        post({ type: 'reset' });

        expect(count).toHaveBeenCalledWith({ type: 'count', payload: { by: 2 } });
        expect(reset).toHaveBeenCalledTimes(1);
    });

    it('ignores types without a handler, and data that is not a message', () => {
        const count = vi.fn();
        renderHook(() => useHostMessages<Message, 'count'>({ count }));

        post({ type: 'reset' });
        post({ type: 'toString' });
        post({ type: 'hasOwnProperty' });
        post('count');
        post(null);
        post({ type: 42 });
        post({ payload: { by: 1 } });

        expect(count).not.toHaveBeenCalled();
    });

    it('calls the handlers of the last render: they see the current state', () => {
        const seen: number[] = [];
        const { result } = renderHook(() => {
            const [total, setTotal] = useState(0);
            useHostMessages<Message>({
                count: message => { seen.push(total); setTotal(total + message.payload.by); },
                reset: () => setTotal(0),
            });
            return total;
        });

        post({ type: 'count', payload: { by: 2 } });
        post({ type: 'count', payload: { by: 3 } });
        expect(result.current).toBe(5);
        expect(seen).toEqual([0, 2]);

        post({ type: 'reset' });
        expect(result.current).toBe(0);
    });

    it('adds one listener, and removes it when the component goes', () => {
        const added = vi.spyOn(window, 'addEventListener');
        const removed = vi.spyOn(window, 'removeEventListener');
        const count = vi.fn();
        const { rerender, unmount } = renderHook(() => useHostMessages<Message, 'count'>({ count }));
        rerender();
        rerender();
        const listeners = added.mock.calls.filter(([type]) => type === 'message');
        expect(listeners).toHaveLength(1);

        unmount();
        expect(removed.mock.calls.filter(([type, listener]) => type === 'message' && listener === listeners[0][1])).toHaveLength(1);
        post({ type: 'count', payload: { by: 1 } });
        expect(count).not.toHaveBeenCalled();
        added.mockRestore();
        removed.mockRestore();
    });

    it('takes only the types of the union, each handler typed with its own message', () => {
        renderHook(() => useHostMessages<Message>({
            count: message => { const by: number = message.payload.by; void by; },
            reset: () => undefined,
            // @ts-expect-error a type the union does not have
            other: () => undefined,
        }));
        renderHook(() => useHostMessages<Message, 'reset'>({
            // @ts-expect-error `reset` has no payload
            reset: message => message.payload,
        }));
    });

    it('needs a handler for every type of the union unless the types it handles are named', () => {
        // @ts-expect-error `reset` has no handler: a message the host adds needs one in the page
        renderHook(() => useHostMessages<Message>({ count: () => undefined }));
        renderHook(() => useHostMessages<Message, 'count'>({ count: () => undefined }));
    });
});
