import type { CaptureTiming } from './capture-timing';

/** bridge 交給 background 的 kcsapi runtime message。 */
export interface KcApiRuntimeMessage {
    type: 'kc:api';
    captureId: string;
    ts: number;
    path: string;
    req: Record<string, string>;
    // 保持原始 response text，避免在遊戲 renderer 中跨 context 複製解析後的大型巢狀物件。
    apiText: string;
    /** 開發用延遲量測；background 不寫入 raw event（見 utils/capture-timing.ts）。 */
    timing?: CaptureTiming;
}

export interface KcApiRuntimeMessageInput {
    path: string;
    req: Record<string, string>;
    apiText: string;
    timing?: CaptureTiming;
}

export interface RuntimeMessageFactory {
    createUuid: () => string;
    now: () => number;
}

/** background 對 kc:api 的錯誤回覆：raw event 保存失敗，可用同一個 envelope 重送。 */
export const KC_API_PERSIST_FAILED = 'persist-failed' as const;
/** background 對 kc:api 的錯誤回覆：captureId 不合格，重送也不會成功。 */
export const KC_API_INVALID_CAPTURE_ID = 'invalid-capture-id' as const;

const errorReply = (reply: unknown): unknown =>
    reply && typeof reply === 'object' ? (reply as { error?: unknown }).error : undefined;

export interface RuntimeMessageSender {
    send: (message: KcApiRuntimeMessage) => Promise<unknown>;
    retryDelay: () => Promise<void>;
}

/** 為已完成清理的封包建立一次固定的傳輸 envelope。 */
export function createKcApiRuntimeMessage(
    input: KcApiRuntimeMessageInput,
    { createUuid, now }: RuntimeMessageFactory,
): KcApiRuntimeMessage {
    return {
        type: 'kc:api',
        captureId: createUuid(),
        ts: now(),
        path: input.path,
        req: input.req,
        apiText: input.apiText,
        ...(input.timing ? { timing: input.timing } : {}),
    };
}

/**
 * 只在第一次失敗後等待並重試一次。失敗包含傳送本身拋錯（SW 被回收、通道關閉），以及
 * background 回覆 raw event 保存失敗。同一個 message 物件會直接重用，避免 retry 改變
 * captureId、時間或封包內容；已保存的事件由 captureId 去重。第二次仍失敗時 reject。
 */
export async function sendKcApiRuntimeMessageWithRetry(
    message: KcApiRuntimeMessage,
    { send, retryDelay }: RuntimeMessageSender,
): Promise<void> {
    let lastError: unknown;
    const attempt = async (): Promise<'delivered' | 'retry' | 'rejected'> => {
        let reply: unknown;
        try {
            reply = await send(message);
        } catch (error) {
            lastError = error;
            return 'retry';
        }
        const error = errorReply(reply);
        lastError = error === undefined ? undefined : new Error(String(error));
        if (error === KC_API_PERSIST_FAILED) return 'retry';
        // 格式錯誤重送也不會成功。
        if (error === KC_API_INVALID_CAPTURE_ID) return 'rejected';
        return 'delivered';
    };
    let outcome = await attempt();
    if (outcome === 'retry') {
        await retryDelay();
        outcome = await attempt();
    }
    if (outcome !== 'delivered') throw lastError;
}
