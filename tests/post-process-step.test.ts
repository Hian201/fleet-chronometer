// utils/post-process-step.ts：後處理步驟的錯誤分類與略過摘要（AGENTS.md 硬約束 4）。
import Dexie from 'dexie';
import { describe, expect, it, vi } from 'vitest';
import {
    MAX_POST_PROCESS_SKIP_ENTRIES,
    isRetryableStorageError,
    mergePostProcessSkip,
    runPostProcessStep,
} from '../utils/post-process-step';

const named = (name: string) => Object.assign(new Error(name), { name });

describe('isRetryableStorageError', () => {
    it('IndexedDB 暫時性錯誤可重試，含 Dexie 包在 inner 的原生錯誤', () => {
        expect(isRetryableStorageError(named('AbortError'))).toBe(true);
        expect(isRetryableStorageError(named('QuotaExceededError'))).toBe(true);
        expect(isRetryableStorageError(new Dexie.DatabaseClosedError())).toBe(true);
        expect(isRetryableStorageError(Object.assign(named('Error'), { inner: named('TransactionInactiveError') }))).toBe(true);
    });

    it('重做也不會成功的錯誤不可重試', () => {
        expect(isRetryableStorageError(new TypeError('x is undefined'))).toBe(false);
        expect(isRetryableStorageError(named('DataError'))).toBe(false);
        expect(isRetryableStorageError(named('ConstraintError'))).toBe(false);
        expect(isRetryableStorageError('boom')).toBe(false);
        expect(isRetryableStorageError(undefined)).toBe(false);
    });
});

describe('runPostProcessStep', () => {
    it('可重試錯誤往外拋，不記錄略過', async () => {
        const onSkip = vi.fn();
        const failure = named('AbortError');
        await expect(runPostProcessStep('snapshot', 'api_port/port', () => { throw failure; }, onSkip))
            .rejects.toBe(failure);
        expect(onSkip).not.toHaveBeenCalled();
    });

    it('不可重試錯誤只記錄名稱並略過，不往外拋', async () => {
        const onSkip = vi.fn();
        const failure = new TypeError('secret value 123');
        await expect(runPostProcessStep('port-alarms', 'api_port/port', async () => { throw failure; }, onSkip))
            .resolves.toBeUndefined();
        expect(onSkip).toHaveBeenCalledWith({ path: 'api_port/port', step: 'port-alarms', error: 'TypeError' }, failure);
    });

    it('成功時不呼叫 onSkip', async () => {
        const onSkip = vi.fn();
        await runPostProcessStep('resources', 'api_port/port', async () => 1, onSkip);
        expect(onSkip).not.toHaveBeenCalled();
    });
});

describe('mergePostProcessSkip', () => {
    const skip = { path: 'api_port/port', step: 'port-alarms', error: 'TypeError' };

    it('同一種略過合併計數並移到最前面', () => {
        let entries = mergePostProcessSkip([], skip, 100);
        entries = mergePostProcessSkip(entries, { ...skip, step: 'resources' }, 200);
        entries = mergePostProcessSkip(entries, skip, 300);
        expect(entries).toEqual([
            { ...skip, count: 2, firstTs: 100, lastTs: 300 },
            { ...skip, step: 'resources', count: 1, firstTs: 200, lastTs: 200 },
        ]);
    });

    it('種類超過上限時丟掉最久沒再發生的', () => {
        let entries = mergePostProcessSkip([], { ...skip, path: 'oldest' }, 0);
        for (let i = 1; i <= MAX_POST_PROCESS_SKIP_ENTRIES; i++) {
            entries = mergePostProcessSkip(entries, { ...skip, path: `p${i}` }, i);
        }
        expect(entries).toHaveLength(MAX_POST_PROCESS_SKIP_ENTRIES);
        expect(entries.some(entry => entry.path === 'oldest')).toBe(false);
    });
});
