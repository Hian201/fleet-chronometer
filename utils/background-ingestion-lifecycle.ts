import type { ApiEventRow, KcDb } from './db';
import {
    ingestWithPostProcessing,
    persistIngestedEvent,
    type IngestionPersistenceDependencies,
} from './ingestion-persistence';

type PersistedEventRow = ApiEventRow & { id: number };

export interface BackgroundIngestionLifecycleDependencies
    extends Pick<IngestionPersistenceDependencies, 'db' | 'postProcess' | 'createCollisionError'> {
    afterRecovery?: () => Promise<void>;
}

function hasCaptureId(event: ApiEventRow): event is ApiEventRow & { captureId: string } {
    return typeof event.captureId === 'string' && event.captureId.length > 0;
}

/**
 * 將上一次 service worker 終止時遺留的 claim 歸還為 pending，再依事件 ID 順序重跑。
 * 只認帶 captureId 的事件——無 captureId 的資料沒有跨 retry 去重保證（既有資料的
 * postProcessState 也可能是 undefined），而 `persistIngestedEvent` 讓沒有
 * captureId 的事件也能進入這個狀態機時，明講了「沒有跨 retry 去重保證」：captureId 正是
 * recovery 敢重跑 postProcess 而不怕副作用重複執行（重複通知等）的依據，沒有它就沒有這個
 * 安全網。故沒有 captureId 的事件卡在 pending/processing 時維持原狀，以免重複執行副作用；
 * `tests/background-ingestion-lifecycle.test.ts` 鎖住這個資料契約。
 */
export async function recoverPendingPostProcessing(
    dependencies: BackgroundIngestionLifecycleDependencies,
): Promise<void> {
    const { db } = dependencies;

    // 同一個 readwrite transaction 內只歸還可識別的 processing claim，避免動到歷史資料。
    await db.transaction('rw', db.events, async () => {
        await db.events
            .where('postProcessState')
            .equals('processing')
            .filter(hasCaptureId)
            .modify({ postProcessState: 'pending' });
    });

    const pending = (await db.events
        .where('postProcessState')
        .equals('pending')
        .filter(hasCaptureId)
        .sortBy('id')) as PersistedEventRow[];

    // 沿用 persist → claim → post-process 狀態機；任何一筆失敗都會由 helper 歸還 pending
    // 並中止，不能越過它處理後面的副作用。
    for (const event of pending) {
        await ingestWithPostProcessing(event, dependencies);
    }
}

/**
 * 單一 service worker 生命週期的 ingestion 閘門。recovery 與每筆 ingestion 共用同一條
 * promise queue：每次收件先保存 raw event，再依事件 ID 排空帶 captureId 的 pending。
 * 排空遇到失敗就停在那一筆，較後事件的副作用不會超前；下一次收件或 SW 重啟時再從它重試，
 * 因此前一筆未完成時新事件仍會落地（AGENTS.md 硬約束 4）。
 */
export class BackgroundIngestionLifecycle {
    readonly recoveryPromise: Promise<void>;
    private queue: Promise<void> = Promise.resolve();

    constructor(
        private readonly dependencies: BackgroundIngestionLifecycleDependencies,
        private readonly onDrainError: (error: unknown) => void = () => undefined,
    ) {
        this.recoveryPromise = this.enqueue(async () => {
            await recoverPendingPostProcessing(this.dependencies);
            await this.dependencies.afterRecovery?.();
        });
    }

    /** 將啟動鬧鐘還原與 onAlarm 排入同一條序列化 queue，避免與新封包競態覆寫。 */
    runSerialized<T>(work: () => Promise<T>): Promise<T> {
        return this.enqueue(work);
    }

    /**
     * 保存成功即 resolve 事件 ID；只有保存本身失敗才 reject，讓傳送端知道要重送。
     * 後處理失敗留在 pending，由下一輪排空負責，不影響回覆。
     */
    ingest(row: ApiEventRow): Promise<number> {
        return this.enqueue(async () => {
            const event = await persistIngestedEvent(row, this.dependencies);
            try {
                await recoverPendingPostProcessing(this.dependencies);
            } catch (error) {
                this.onDrainError(error);
            }
            return event.id;
        });
    }

    private enqueue<T>(work: () => Promise<T>): Promise<T> {
        const result = this.queue.then(work);
        // 一筆工作失敗不得讓 queue 停擺；順序由排空時「失敗即停」保證。
        this.queue = result.then(() => undefined, () => undefined);
        return result;
    }
}
