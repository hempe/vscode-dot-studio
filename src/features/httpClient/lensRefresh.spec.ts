// #182: VS Code cancels a file's lens question when its editor loses the focus right after opening; a shown .http editor that was not
// asked gets a refresh (onDidChangeCodeLenses), a few times at most
import { LensEditor, UnaskedLensRefresh } from './lensRefresh';

const editor = (uri: string): LensEditor => ({ document: { uri: { toString: () => uri } } });
const isHttp = (e: LensEditor) => e.document.uri.toString().endsWith('.http');

describe('UnaskedLensRefresh', () => {
    let refresh: jest.Mock;
    let watch: UnaskedLensRefresh;
    beforeEach(() => {
        jest.useFakeTimers();
        refresh = jest.fn();
        watch = new UnaskedLensRefresh(isHttp, refresh, 1000, 3);
    });
    afterEach(() => {
        watch.dispose();
        jest.useRealTimers();
    });

    it('refreshes a shown .http editor that VS Code did not ask, until it is asked', () => {
        watch.visibleEditorsChanged([editor('file:///a.http')]);
        jest.advanceTimersByTime(999);
        expect(refresh).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(refresh).toHaveBeenCalledTimes(1);
        watch.asked('file:///a.http');
        jest.advanceTimersByTime(5000);
        expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('nothing when VS Code asked in time, also when it asked before the editor was reported shown', () => {
        watch.asked('file:///b.http');
        watch.visibleEditorsChanged([editor('file:///a.http'), editor('file:///b.http')]);
        watch.asked('file:///a.http');
        jest.advanceTimersByTime(10000);
        expect(refresh).not.toHaveBeenCalled();
    });

    it('gives up after the given number of refreshes', () => {
        watch.visibleEditorsChanged([editor('file:///a.http')]);
        jest.advanceTimersByTime(10000);
        expect(refresh).toHaveBeenCalledTimes(3);
    });

    it('not for other files, nor for an editor closed before', () => {
        watch.visibleEditorsChanged([editor('file:///Program.cs'), editor('file:///a.http')]);
        watch.visibleEditorsChanged([editor('file:///Program.cs')]);
        jest.advanceTimersByTime(10000);
        expect(refresh).not.toHaveBeenCalled();
    });

    it('a file shown again must be asked again; one that stays visible is not watched again', () => {
        watch.visibleEditorsChanged([editor('file:///a.http')]);
        watch.asked('file:///a.http');
        jest.advanceTimersByTime(1000);
        // another editor beside it: a.http stays, no new watch
        watch.visibleEditorsChanged([editor('file:///a.http'), editor('file:///b.cs')]);
        jest.advanceTimersByTime(10000);
        expect(refresh).not.toHaveBeenCalled();
        // hidden, then shown again without a question
        watch.visibleEditorsChanged([]);
        watch.visibleEditorsChanged([editor('file:///a.http')]);
        jest.advanceTimersByTime(1000);
        expect(refresh).toHaveBeenCalledTimes(1);
    });
});
