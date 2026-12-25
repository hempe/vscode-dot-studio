import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * A handler per message type of a webview's union (`SolutionUiCmd`, `ConfigurationManagerMessage`, ...). By default every
 * type needs one (a message the host adds is a compile error until the page handles it); `Handled` names the types one
 * component of a page handles when the page splits them over two (the Solution Explorer, the NuGet manager).
 */
export type HostMessageHandlers<M extends { readonly type: string }, Handled extends M['type'] = M['type']> = {
    readonly [K in Handled]: (message: Extract<M, { readonly type: K }>) => void;
};

/**
 * Listens to the messages the extension posts to this webview and hands each one to the handler of its type; the one
 * listener of every page (architecture finding 26).
 *
 * `M` is the webview's message union: a handler gets the message of its type, a type the union does not have is a
 * compile error. The listener is added once; it always calls the handlers of the last render, so they can read
 * the component's current state. Data that is not a message (no string `type`) and types without a handler are ignored.
 * Call it before the effect that posts `ready`: effects run in order, so the listener is there when the answer comes.
 */
export function useHostMessages<M extends { readonly type: string }, Handled extends M['type'] = M['type']>(handlers: HostMessageHandlers<M, Handled>): void {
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
            const handler = (current.current as unknown as Record<string, ((message: M) => void) | undefined>)[type];
            handler?.(message as M);
        };
        window.addEventListener('message', listener);
        return () => window.removeEventListener('message', listener);
    }, []);
}
