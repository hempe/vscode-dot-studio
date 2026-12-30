import { describe, expect, it, vi } from "vitest";
import { assertNever } from '../../../core/assertNever';

type Message = { type: 'a' } | { type: 'b' };

/** A switch that forgot `b`: `npm run typecheck` checks this file, so the expected error is checked too */
function forgotten(message: Message, report: (value: unknown) => void): void {
    switch (message.type) {
        case 'a':
            break;
        default:
            // @ts-expect-error `b` has no case: the message is not `never`
            assertNever(message, report);
    }
}

function complete(message: Message, report: (value: unknown) => void): void {
    switch (message.type) {
        case 'a':
        case 'b':
            break;
        default:
            assertNever(message, report);
    }
}

describe('assertNever', () => {
    it('reports, without throwing, a message the switch does not know (an older webview sent it)', () => {
        const report = vi.fn();
        complete({ type: 'c' } as unknown as Message, report);
        expect(report).toHaveBeenCalledWith({ type: 'c' });
    });

    it('lets a known message through without a report', () => {
        const report = vi.fn();
        complete({ type: 'b' }, report);
        forgotten({ type: 'a' }, report);
        expect(report).not.toHaveBeenCalled();
    });
});
