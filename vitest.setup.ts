// Vitest's setup file (vitest.config.mts, setupFiles): runs in every test file before its tests
import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

// Mock console methods to reduce noise in tests
global.console = {
  ...console,
  log: vi.fn(),
  debug: vi.fn(),
  info: vi.fn(),
  error: console.error, // Keep errors visible
};

// Mock VS Code API for webview tests
(globalThis as Record<string, unknown>).acquireVsCodeApi = vi.fn(() => ({
  postMessage: vi.fn(),
  setState: vi.fn(),
  getState: vi.fn()
}));

// Mock window methods used in tests
Object.defineProperty(window, 'innerWidth', {
  writable: true,
  configurable: true,
  value: 1024,
});

Object.defineProperty(window, 'innerHeight', {
  writable: true,
  configurable: true,
  value: 768,
});

// Testing Library's waitFor moves the fake clock while it waits when it finds Jest's fake timers (a global `jest` and a faked
// setTimeout); with Vitest's it would wait on a clock that never moves. The same for Vitest's fake timers:
(globalThis as Record<string, unknown>).jest = { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) };
