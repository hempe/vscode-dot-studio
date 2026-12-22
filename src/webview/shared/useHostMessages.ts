import { useEffect, useLayoutEffect, useRef } from 'react';

/** A handler per message type of a webview's union (`SolutionUiCmd`, `NuGetUiCmd`, ...); a type without one is ignored */
export type HostMessageHandlers<M extends { readonly type: string }> = {
    readonly [K in M['type']]?: (message: Extract<M, { readonly type: K }>) => void;
};

/**
 * Listens to the messages the extension posts to this webview and hands each one to the handler of its type.
 *
 * `M` is the webview's message union: a handler gets the message of its type, a type the union does not have is a
 * compile error. The listener is added once; it always calls the handlers of the last render, so they can read
 * the component's current state. Data that is not a message (no string `type`) and types without a handler are ignored.
 */
export function useHostMessages<M extends { readonly type: string }>(handlers: HostMessageHandlers<M>): void {
    const current = useRef(handlers);
    useLayoutEffect(() => {
        current.current = handlers;
    });
    useEffect(() => {
        const listener = (event: MessageEvent) => {
            const message: unknown = event.data;
            if (typeof message !== 'object' || message === null || typeof (message as { type?: unknown }).type !== 'string') {
                return;
            }
            const type = (message as { type: string }).type;
            if (!Object.prototype.hasOwnProperty.call(current.current, type)) {
                return;
            }
            const handler = (current.current as Record<string, ((message: M) => void) | undefined>)[type];
            handler?.(message as M);
        };
        window.addEventListener('message', listener);
        return () => window.removeEventListener('message', listener);
    }, []);
}
