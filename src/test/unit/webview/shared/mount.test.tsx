// A webview that fails shows why instead of a blank page (C# Solution Explorer's #21 and #57 had blank views no test caught)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { act } from '@testing-library/react';
import { mount } from '../../../../webview/shared/mount';

const Broken = (): React.ReactElement => { throw new Error('boom in render'); };

describe('mount', () => {
    beforeEach(() => { document.body.innerHTML = '<div id="root"></div>'; vi.spyOn(console, 'error').mockImplementation(() => { }); });
    afterEach(() => { vi.restoreAllMocks(); });

    it('renders the app into #root', async () => {
        await act(async () => { mount(<p>hello</p>); });
        expect(document.getElementById('root')?.textContent).toBe('hello');
    });

    it('shows the error instead of a blank view when the app fails to render', async () => {
        await act(async () => { mount(<Broken />); });
        const text = document.getElementById('root')?.textContent ?? '';
        expect(text).toContain('This view could not be shown');
        expect(text).toContain('boom in render');
        expect(document.querySelector('[role="alert"]')).toBeTruthy();
    });

    it('every webview starts through mount, so none can stay blank', () => {
        const root = path.join(__dirname, '../../../../webview');
        const entries = fs.readdirSync(root).map(name => path.join(root, name, 'index.tsx')).filter(file => fs.existsSync(file));
        expect(entries.length).toBeGreaterThan(5);
        for (const entry of entries) {
            const source = fs.readFileSync(entry, 'utf8');
            expect({ entry: path.relative(root, entry), mounted: /\bmount\(/.test(source) && !/createRoot/.test(source) }).toEqual({ entry: path.relative(root, entry), mounted: true });
        }
    });
});
