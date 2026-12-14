// 純函式、零 chrome.* 依賴。後處理單一步驟的錯誤分類（AGENTS.md 硬約束 4）：
// 暫時性的 IndexedDB 錯誤整筆退回 pending 重試；重做也不會成功的錯誤只略過該步驟，
// 否則一筆結構異常的封包會擋住之後所有事件的快照、資源序列與通知。

/** db.meta 中略過步驟摘要的鍵（列型別見 utils/db.ts PostProcessSkipMetaRow）。 */
export const POST_PROCESS_SKIP_META_KEY = 'post-process-skips' as const;
/** background 更新略過摘要後廣播，已開的面板收到就重讀。 */
export const MSG_POST_PROCESS_SKIPS = 'kc:post-process-skips' as const;

/**
 * 視為暫時性的錯誤名稱：IndexedDB 原生 DOMException 與 Dexie 包裝後的名稱。
 * DataError（無效鍵）、ConstraintError 與一般 TypeError 重做結果相同，不列入。
 */
const RETRYABLE_ERROR_NAMES = new Set([
    'AbortError',
    'TimeoutError',
    'UnknownError',
    'QuotaExceededError',
    'InvalidStateError',
    'TransactionInactiveError',
    'DatabaseClosedError',
    'OpenFailedError',
    'PrematureCommitError',
    'VersionChangeError',
]);

function errorName(error: unknown): string | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const name = (error as { name?: unknown }).name;
    return typeof name === 'string' ? name : undefined;
}

/** Dexie 會把原生錯誤包在 `inner`，兩層都要看。 */
export function isRetryableStorageError(error: unknown): boolean {
    let current: unknown = error;
    for (let depth = 0; depth < 3 && current && typeof current === 'object'; depth++) {
        const name = errorName(current);
        if (name && RETRYABLE_ERROR_NAMES.has(name)) return true;
        current = (current as { inner?: unknown }).inner;
    }
    return false;
}

export interface SkippedPostProcessStep {
    path: string;
    step: string;
    /** 只記錯誤名稱：訊息可能夾帶鍵值或封包內容。 */
    error: string;
}

/** 執行一個後處理步驟；不可重試的錯誤交給 onSkip，可重試的往外拋。 */
export async function runPostProcessStep(
    step: string,
    path: string,
    work: () => unknown,
    onSkip: (skipped: SkippedPostProcessStep, error: unknown) => Promise<void> | void,
): Promise<void> {
    try {
        await work();
    } catch (error) {
        if (isRetryableStorageError(error)) throw error;
        await onSkip({ path, step, error: errorName(error) ?? 'Error' }, error);
    }
}

export interface PostProcessSkipEntry extends SkippedPostProcessStep {
    count: number;
    firstTs: number;
    lastTs: number;
}

/** 摘要最多保留的種類數；超過時丟掉最久沒再發生的。 */
export const MAX_POST_PROCESS_SKIP_ENTRIES = 20;

/** 同一 path＋步驟＋錯誤名稱合併計數，最新發生的排在前面。 */
export function mergePostProcessSkip(
    entries: readonly PostProcessSkipEntry[],
    skipped: SkippedPostProcessStep,
    now: number,
): PostProcessSkipEntry[] {
    const same = (entry: PostProcessSkipEntry) =>
        entry.path === skipped.path && entry.step === skipped.step && entry.error === skipped.error;
    const existing = entries.find(same);
    const merged: PostProcessSkipEntry = existing
        ? { ...existing, count: existing.count + 1, lastTs: now }
        : { ...skipped, count: 1, firstTs: now, lastTs: now };
    return [merged, ...entries.filter(entry => !same(entry))].slice(0, MAX_POST_PROCESS_SKIP_ENTRIES);
}
