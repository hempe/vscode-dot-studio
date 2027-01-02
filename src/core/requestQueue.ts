import { logger } from './logger';

const log = logger('RequestQueue');

/**
 * Shared static request queue that limits the number of parallel async operations
 * Usage: const result = await RequestQueue.next(() => myAsyncCall());
 */
export class RequestQueue {
    private readonly maxConcurrent: number;
    private currentlyRunning: number = 0;
    private queue: Array<{
        task: () => Promise<any>;
        label?: string;
        queuedAt: number;
        resolve: (value: any) => void;
        reject: (error: any) => void;
    }> = [];

    /**
     * `name`: the queue's name in the log. A named queue logs, for each task given a label, how long it waited for its turn and
     * how long it ran, so a slow step can be told apart: our queue or the work itself (a feed's answer) (#227)
     */
    constructor(maxConcurrent: number = 10, private readonly name?: string) {
        this.maxConcurrent = maxConcurrent;
    }

    /**
     * Add a request to the queue and execute when slot becomes available
     * @param task The async function to execute
     * @param label What the task is, for the log of a named queue (a package id)
     * @returns Promise that resolves with the task result
     */
    public next<T>(task: () => Promise<T>, label?: string): Promise<T> {
        return this.enqueue(task, label);
    }

    /**
     * Clear all pending requests in the queue
     */
    public clear(): void {
        this.queue.forEach(item => {
            item.reject(new Error('Request queue cleared'));
        });
        this.queue = [];
    }

    private enqueue<T>(task: () => Promise<T>, label?: string): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            this.queue.push({ task, label, queuedAt: Date.now(), resolve, reject });
            void this.processQueue();
        });
    }

    private async processQueue(): Promise<void> {
        if (this.currentlyRunning >= this.maxConcurrent || this.queue.length === 0) {
            return;
        }

        const item = this.queue.shift();
        if (!item) {
            return;
        }

        this.currentlyRunning++;
        const started = Date.now();
        const logTimes = (succeeded: boolean) => {
            if (this.name && item.label !== undefined) {
                log.debug(`${this.name}: ${item.label} waited ${started - item.queuedAt} ms in the queue, ${succeeded ? 'done' : 'failed'} in ${Date.now() - started} ms`);
            }
        };

        try {
            const result = await item.task();
            logTimes(true);
            item.resolve(result);
        } catch (error) {
            logTimes(false);
            item.reject(error);
        } finally {
            this.currentlyRunning--;
            // Process next item in queue (a promise rather than setImmediate, which browsers and jsdom lack)
            void Promise.resolve().then(() => this.processQueue());
        }
    }
}