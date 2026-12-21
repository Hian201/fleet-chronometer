// 背景通知排程的持久化、跨瀏覽器重啟還原與對帳（純函式核心，零 chrome.*／browser.* 依賴）。
// Firefox 的 browser.alarms 不跨瀏覽器重啟保留，故以 db.meta['alarm-schedule'] 為單一權威來源，
// 保留原訂絕對時刻供啟動還原與對帳，並比對 scheduledTime 擋掉重排前的舊 onAlarm 觸發。

import type { CondAlarm } from './cond-alarms';
import type { AlarmScheduleMetaRow, KcDb, ScheduledAlarmEntry } from './db';
import { createEventNotificationId } from './event-notification';
import { lookupNdockTime } from './ndock-time';

export const ALARM_SCHEDULE_META_KEY = 'alarm-schedule' as const;
/** 遠征提前通知時間：遊戲機制中剩餘 1 分鐘回港即自動結算。 */
export const EARLY_MS = 60_000;
/** 瀏覽器排程時間比對容許誤差（毫秒）。 */
export const ALARM_TIME_TOLERANCE_MS = 1_000;

export const MISSION_ALARM_RE = /^第(\d+)艦隊 遠征帰投$/;
export const NDOCK_ALARM_RE = /^入渠ドック(\d+) 修理完了$/;

export const missionAlarmName = (deckId: number): string => `第${deckId}艦隊 遠征帰投`;
export const ndockAlarmName = (dockId: number): string => `入渠ドック${dockId} 修理完了`;

export interface AlarmHandle {
    name: string;
    scheduledTime: number;
}

export interface AlarmBackend {
    getAll(): Promise<AlarmHandle[]>;
    create(name: string, alarmInfo: { when: number }): Promise<void> | void;
    clear(name: string): Promise<boolean> | Promise<void> | boolean | void;
    clearAll(): Promise<boolean> | Promise<void> | boolean | void;
}

export interface AlarmSyncHandlers {
    alarms: AlarmBackend;
    notifyNow(message: string, notificationId?: string): Promise<void>;
    now?: () => number;
}

export interface NdockSnapshotItem {
    api_id?: number;
    api_state?: number;
    api_complete_time?: number;
}

export interface PortAlarmPayload {
    api_deck_port?: Array<{ api_mission?: number[] }>;
    api_ndock?: NdockSnapshotItem[];
}

function validEntry(entry: unknown): entry is ScheduledAlarmEntry {
    if (!entry || typeof entry !== 'object') return false;
    const candidate = entry as Partial<ScheduledAlarmEntry>;
    return typeof candidate.name === 'string'
        && candidate.name.length > 0
        && (candidate.kind === 'mission' || candidate.kind === 'ndock' || candidate.kind === 'cond')
        && typeof candidate.when === 'number'
        && Number.isFinite(candidate.when);
}

function normalizeEntries(entries: readonly ScheduledAlarmEntry[]): ScheduledAlarmEntry[] {
    const byName = new Map<string, ScheduledAlarmEntry>();
    for (const entry of entries) {
        if (validEntry(entry)) byName.set(entry.name, { ...entry });
    }
    return [...byName.values()];
}

async function readScheduleRow(db: Pick<KcDb, 'meta'>): Promise<AlarmScheduleMetaRow | undefined> {
    const row = await db.meta.get(ALARM_SCHEDULE_META_KEY);
    if (!row || row.key !== ALARM_SCHEDULE_META_KEY || !Array.isArray(row.entries)) return undefined;
    return row;
}

async function writeScheduleEntries(
    db: Pick<KcDb, 'meta'>,
    entries: readonly ScheduledAlarmEntry[],
    now: number,
): Promise<ScheduledAlarmEntry[]> {
    const normalized = normalizeEntries(entries);
    await db.meta.put({
        key: ALARM_SCHEDULE_META_KEY,
        entries: normalized,
        updatedAt: now,
    } satisfies AlarmScheduleMetaRow);
    return normalized;
}

async function mutateScheduleEntries(
    db: Pick<KcDb, 'meta' | 'transaction'>,
    now: number,
    updater: (entries: ScheduledAlarmEntry[]) => ScheduledAlarmEntry[],
): Promise<ScheduledAlarmEntry[]> {
    return db.transaction('rw', db.meta, async () => {
        const current = await readScheduleRow(db);
        const next = updater(current ? normalizeEntries(current.entries) : []);
        return writeScheduleEntries(db, next, now);
    });
}

function sameAlarmTime(a: number, b: number): boolean {
    return Math.abs(a - b) <= ALARM_TIME_TOLERANCE_MS;
}

/**
 * 以排程清單為準對帳瀏覽器鬧鐘：補建缺少或時刻不符的鬧鐘，並清除多餘殘留鬧鐘。
 */
export async function reconcileBrowserAlarms(
    entries: readonly ScheduledAlarmEntry[],
    alarms: AlarmBackend,
    now: number = Date.now(),
): Promise<void> {
    const desired = new Map<string, ScheduledAlarmEntry>();
    for (const entry of entries) {
        if (validEntry(entry) && entry.when > now) desired.set(entry.name, entry);
    }

    const existing = await alarms.getAll();
    const existingByName = new Map<string, AlarmHandle>();
    for (const alarm of existing) {
        if (!desired.has(alarm.name)) {
            await alarms.clear(alarm.name);
        } else {
            existingByName.set(alarm.name, alarm);
        }
    }

    for (const [name, entry] of desired) {
        const current = existingByName.get(name);
        if (!current || !sameAlarmTime(current.scheduledTime, entry.when)) {
            await alarms.create(name, { when: entry.when });
        }
    }
}

/**
 * 遠征通知：同一艦隊的同一個完成時刻只通知一次；先寫入 db.meta／db.notified 再操作瀏覽器鬧鐘。
 */
export async function scheduleMissionAlarm(
    db: Pick<KcDb, 'meta' | 'notified' | 'transaction'>,
    deckId: number,
    completeAt: number,
    handlers: AlarmSyncHandlers,
    notificationId?: string,
): Promise<void> {
    // NaN 不是合法 IndexedDB key：get() 會丟 DataError，擋住所有後續事件。
    if (!Number.isSafeInteger(deckId) || deckId < 1 || !Number.isFinite(completeAt) || completeAt <= 0) return;
    const now = (handlers.now ?? Date.now)();
    const done = await db.notified.get(deckId);
    if (done?.completeAt === completeAt) return;

    const name = missionAlarmName(deckId);
    const when = completeAt - EARLY_MS;
    if (when <= now) {
        await mutateScheduleEntries(db, now, entries => entries.filter(entry => entry.name !== name));
        await handlers.alarms.clear(name);
        // 先記錄再通知：寧可漏發也不重發。
        await db.notified.put({ deckId, completeAt, ts: now });
        await handlers.notifyNow(name, notificationId);
        return;
    }

    await mutateScheduleEntries(db, now, entries => [
        ...entries.filter(entry => entry.name !== name),
        { name, kind: 'mission', when, deckId, completeAt },
    ]);
    await handlers.alarms.create(name, { when });
}

/** 開始一般入渠時鎖定原訂絕對時刻（event.ts + ndockMs），重啟不延後。 */
export async function scheduleNdockStartAlarm(
    db: Pick<KcDb, 'meta' | 'transaction'>,
    dockId: number,
    when: number,
    handlers: AlarmSyncHandlers,
): Promise<void> {
    const now = (handlers.now ?? Date.now)();
    if (!Number.isSafeInteger(dockId) || dockId < 1 || !Number.isFinite(when) || when <= now) return;
    const name = ndockAlarmName(dockId);
    await mutateScheduleEntries(db, now, entries => [
        ...entries.filter(entry => entry.name !== name),
        { name, kind: 'ndock', when, dockId },
    ]);
    await handlers.alarms.create(name, { when });
}

/** 依 api_get_member/ndock 快照批次寫入或清除各渠位鬧鐘。 */
export async function syncNdockSnapshotAlarms(
    db: Pick<KcDb, 'meta' | 'transaction'>,
    docks: readonly NdockSnapshotItem[],
    handlers: AlarmSyncHandlers,
): Promise<void> {
    const now = (handlers.now ?? Date.now)();
    const updates = new Map<string, ScheduledAlarmEntry | null>();
    for (const [i, dock] of docks.entries()) {
        const dockId = Number(dock?.api_id) || i + 1;
        const name = ndockAlarmName(dockId);
        const completeAt = Number(dock?.api_complete_time);
        if (Number(dock?.api_state) > 0 && Number.isFinite(completeAt) && completeAt > now) {
            updates.set(name, { name, kind: 'ndock', when: completeAt, dockId });
        } else {
            updates.set(name, null);
        }
    }

    await mutateScheduleEntries(db, now, entries => {
        const kept = entries.filter(entry => !updates.has(entry.name));
        for (const entry of updates.values()) {
            if (entry) kept.push(entry);
        }
        return kept;
    });

    for (const [name, entry] of updates) {
        if (entry) await handlers.alarms.create(name, { when: entry.when });
        else await handlers.alarms.clear(name);
    }
}

/** 高速修復材撤除對應渠位的完成通知。 */
export async function clearNdockAlarm(
    db: Pick<KcDb, 'meta' | 'transaction'>,
    dockId: number,
    handlers: AlarmSyncHandlers,
): Promise<void> {
    if (!Number.isSafeInteger(dockId) || dockId < 1) return;
    const now = (handlers.now ?? Date.now)();
    const name = ndockAlarmName(dockId);
    await mutateScheduleEntries(db, now, entries => entries.filter(entry => entry.name !== name));
    await handlers.alarms.clear(name);
}

/** 只替換士氣通知，保留遠征與入渠通知。 */
export async function replaceCondAlarms(
    db: Pick<KcDb, 'meta' | 'transaction'>,
    condAlarms: readonly CondAlarm[],
    handlers: AlarmSyncHandlers,
): Promise<void> {
    const now = (handlers.now ?? Date.now)();
    const nextCond = condAlarms
        .filter(alarm => Number.isFinite(alarm.when) && alarm.when > now)
        .map((alarm): ScheduledAlarmEntry => ({ name: alarm.name, kind: 'cond', when: alarm.when }));
    const entries = await mutateScheduleEntries(db, now, current => [
        ...current.filter(entry => entry.kind !== 'cond'),
        ...nextCond,
    ]);
    await reconcileBrowserAlarms(entries, handlers.alarms, now);
}

/**
 * 母港到達時重建全部排程：保留尚未反映在 port.api_ndock 中的未來入渠鬧鐘，
 * 立即補發已到期但未通知的遠征，並寫入 db.meta 後對帳瀏覽器鬧鐘。
 */
export async function replacePortAlarms(
    db: Pick<KcDb, 'meta' | 'notified' | 'transaction'>,
    api: PortAlarmPayload,
    eventId: number,
    condAlarms: readonly CondAlarm[],
    handlers: AlarmSyncHandlers,
): Promise<void> {
    const now = (handlers.now ?? Date.now)();
    const currentRow = await readScheduleRow(db);
    const staleDockByName = new Map<string, ScheduledAlarmEntry>();
    for (const entry of currentRow?.entries ?? []) {
        if (entry.kind === 'ndock' && entry.when > now) staleDockByName.set(entry.name, entry);
    }
    for (const alarm of await handlers.alarms.getAll()) {
        const match = NDOCK_ALARM_RE.exec(alarm.name);
        if (match && alarm.scheduledTime > now && !staleDockByName.has(alarm.name)) {
            const dockId = Number(match[1]);
            staleDockByName.set(alarm.name, {
                name: alarm.name,
                kind: 'ndock',
                when: alarm.scheduledTime,
                ...(Number.isSafeInteger(dockId) && dockId >= 1 ? { dockId } : {}),
            });
        }
    }

    const nextEntries: ScheduledAlarmEntry[] = [];
    const expiredMissions: Array<{ deckId: number; completeAt: number; name: string; notificationId: string }> = [];

    for (const [i, deck] of (api.api_deck_port ?? []).entries()) {
        const deckId = i + 1;
        const status = Number(deck?.api_mission?.[0] ?? 0);
        const completeAt = Number(deck?.api_mission?.[2] ?? 0);
        if (status > 0 && Number.isFinite(completeAt) && completeAt > 0) {
            const done = await db.notified.get(deckId);
            if (done?.completeAt === completeAt) continue;
            const name = missionAlarmName(deckId);
            const when = completeAt - EARLY_MS;
            if (when <= now) {
                expiredMissions.push({
                    deckId,
                    completeAt,
                    name,
                    notificationId: createEventNotificationId(eventId, `port-mission-${deckId}`),
                });
            } else {
                nextEntries.push({ name, kind: 'mission', when, deckId, completeAt });
            }
        }
    }

    const recreatedDockNames = new Set<string>();
    for (const [i, dock] of (api.api_ndock ?? []).entries()) {
        const dockId = i + 1;
        const completeAt = Number(dock?.api_complete_time ?? 0);
        if (Number(dock?.api_state) > 0 && Number.isFinite(completeAt) && completeAt > now) {
            const name = ndockAlarmName(dockId);
            recreatedDockNames.add(name);
            nextEntries.push({ name, kind: 'ndock', when: completeAt, dockId });
        }
    }
    for (const [name, stale] of staleDockByName) {
        if (!recreatedDockNames.has(name)) nextEntries.push(stale);
    }

    for (const alarm of condAlarms) {
        if (Number.isFinite(alarm.when) && alarm.when > now) {
            nextEntries.push({ name: alarm.name, kind: 'cond', when: alarm.when });
        }
    }

    const persisted = await db.transaction('rw', db.meta, async () =>
        writeScheduleEntries(db, nextEntries, now));
    await reconcileBrowserAlarms(persisted, handlers.alarms, now);

    for (const expired of expiredMissions) {
        const done = await db.notified.get(expired.deckId);
        if (done?.completeAt === expired.completeAt) continue;
        await db.notified.put({ deckId: expired.deckId, completeAt: expired.completeAt, ts: now });
        await handlers.notifyNow(expired.name, expired.notificationId);
    }
}

async function restoreFromSnapshotFallback(
    db: Pick<KcDb, 'events' | 'meta' | 'notified' | 'snapshot' | 'transaction'>,
    handlers: AlarmSyncHandlers,
    now: number,
): Promise<void> {
    const port = await db.snapshot.get('api_port/port');
    if (!port) return;

    const missions = new Map<number, ScheduledAlarmEntry>();
    const ndocks = new Map<number, ScheduledAlarmEntry>();

    const applyPortPayload = (payload: PortAlarmPayload | undefined) => {
        missions.clear();
        ndocks.clear();
        for (const [i, deck] of (payload?.api_deck_port ?? []).entries()) {
            const deckId = i + 1;
            const status = Number(deck?.api_mission?.[0] ?? 0);
            const completeAt = Number(deck?.api_mission?.[2] ?? 0);
            const when = completeAt - EARLY_MS;
            if (status > 0 && Number.isFinite(completeAt) && when > now) {
                missions.set(deckId, {
                    name: missionAlarmName(deckId),
                    kind: 'mission',
                    when,
                    deckId,
                    completeAt,
                });
            }
        }
        for (const [i, dock] of (payload?.api_ndock ?? []).entries()) {
            const dockId = i + 1;
            const completeAt = Number(dock?.api_complete_time ?? 0);
            if (Number(dock?.api_state) > 0 && Number.isFinite(completeAt) && completeAt > now) {
                ndocks.set(dockId, {
                    name: ndockAlarmName(dockId),
                    kind: 'ndock',
                    when: completeAt,
                    dockId,
                });
            }
        }
    };

    applyPortPayload(port.api as PortAlarmPayload | undefined);

    // 扣除快照之後仍保留在 db.events 的變更事件，避免復活已高速修復／空渠／強制回港的舊鬧鐘。
    if (typeof port.eventId === 'number') {
        const after = await db.events.where('id').above(port.eventId).sortBy('id');
        for (const event of after) {
            const api = event.api as Record<string, unknown> | undefined;
            const req = event.req as Record<string, unknown> | undefined;
            if (event.path === 'api_port/port') {
                applyPortPayload(api as PortAlarmPayload | undefined);
            } else if (event.path === 'api_req_nyukyo/speedchange') {
                const dockId = Number(req?.api_ndock_id);
                if (Number.isSafeInteger(dockId) && dockId >= 1) ndocks.delete(dockId);
            } else if (event.path === 'api_get_member/ndock' && Array.isArray(api)) {
                for (const [i, dock] of (api as NdockSnapshotItem[]).entries()) {
                    const dockId = Number(dock?.api_id) || i + 1;
                    const completeAt = Number(dock?.api_complete_time ?? 0);
                    if (Number(dock?.api_state) > 0 && Number.isFinite(completeAt) && completeAt > now) {
                        ndocks.set(dockId, { name: ndockAlarmName(dockId), kind: 'ndock', when: completeAt, dockId });
                    } else {
                        ndocks.delete(dockId);
                    }
                }
            } else if (event.path === 'api_req_nyukyo/start') {
                const dockId = Number(req?.api_ndock_id);
                if (Number.isSafeInteger(dockId) && dockId >= 1) {
                    if (req?.api_highspeed === '1') {
                        ndocks.delete(dockId);
                    } else if (typeof event.id === 'number') {
                        const ndockMs = Number(api?.api_ndock_time || 0)
                            || await lookupNdockTime(db, Number(req?.api_ship_id), event.id);
                        const when = event.ts + ndockMs;
                        if (ndockMs > 0 && Number.isFinite(when) && when > now) {
                            ndocks.set(dockId, { name: ndockAlarmName(dockId), kind: 'ndock', when, dockId });
                        } else {
                            ndocks.delete(dockId);
                        }
                    }
                }
            } else if (event.path === 'api_req_mission/start') {
                const deckId = Number(req?.api_deck_id);
                const completeAt = Number(api?.api_complatetime ?? 0);
                const when = completeAt - EARLY_MS;
                if (Number.isSafeInteger(deckId) && deckId >= 1) {
                    if (Number.isFinite(completeAt) && when > now) {
                        missions.set(deckId, { name: missionAlarmName(deckId), kind: 'mission', when, deckId, completeAt });
                    } else {
                        missions.delete(deckId);
                    }
                }
            } else if (event.path === 'api_req_mission/return_instruction') {
                const deckId = Number(req?.api_deck_id);
                const missionArr = Array.isArray(api?.api_mission) ? api.api_mission : undefined;
                const completeAt = Number(missionArr?.[2] ?? 0);
                const when = completeAt - EARLY_MS;
                if (Number.isSafeInteger(deckId) && deckId >= 1) {
                    if (Number.isFinite(completeAt) && when > now) {
                        missions.set(deckId, { name: missionAlarmName(deckId), kind: 'mission', when, deckId, completeAt });
                    } else {
                        missions.delete(deckId);
                    }
                }
            } else if (event.path === 'api_req_mission/result') {
                const deckId = Number(req?.api_deck_id);
                if (Number.isSafeInteger(deckId) && deckId >= 1) missions.delete(deckId);
            }
        }
    }

    const future: ScheduledAlarmEntry[] = [];
    for (const entry of missions.values()) {
        if (typeof entry.deckId === 'number' && typeof entry.completeAt === 'number') {
            const done = await db.notified.get(entry.deckId);
            if (done?.completeAt === entry.completeAt) continue;
        }
        future.push(entry);
    }
    for (const entry of ndocks.values()) future.push(entry);

    const persisted = await db.transaction('rw', db.meta, async () =>
        writeScheduleEntries(db, future, now));
    await reconcileBrowserAlarms(persisted, handlers.alarms, now);
}

/**
 * 瀏覽器啟動或擴充原地更新時還原鬧鐘，並校正瀏覽器實例與 db.meta 的差異。
 * 離線期間已到期的遠征與入渠補發一次通知；離線期間已到期的士氣直接略過不補發。
 */
export async function restoreAlarmsOnStartup(
    db: Pick<KcDb, 'events' | 'meta' | 'notified' | 'snapshot' | 'transaction'>,
    handlers: AlarmSyncHandlers,
): Promise<void> {
    const now = (handlers.now ?? Date.now)();
    const row = await readScheduleRow(db);
    if (!row) {
        await restoreFromSnapshotFallback(db, handlers, now);
        return;
    }

    const all = normalizeEntries(row.entries);
    const future = all.filter(entry => entry.when > now);
    const expired = all.filter(entry => entry.when <= now);

    // 先移除過期項再補發通知：寧可漏發不重發。
    const persisted = await db.transaction('rw', db.meta, async () =>
        writeScheduleEntries(db, future, now));

    for (const entry of expired) {
        if (entry.kind === 'mission') {
            const deckId = entry.deckId ?? Number(MISSION_ALARM_RE.exec(entry.name)?.[1]);
            const completeAt = entry.completeAt ?? (entry.when + EARLY_MS);
            if (!Number.isSafeInteger(deckId) || deckId < 1 || !Number.isFinite(completeAt) || completeAt <= 0) continue;
            const done = await db.notified.get(deckId);
            if (done?.completeAt === completeAt) continue;
            await db.notified.put({ deckId, completeAt, ts: now });
            await handlers.notifyNow(entry.name);
        } else if (entry.kind === 'ndock') {
            await handlers.notifyNow(entry.name);
        }
        // entry.kind === 'cond'：離線期間到期的士氣通知直接略過不補發。
    }

    await reconcileBrowserAlarms(persisted, handlers.alarms, now);
}

/**
 * 處理瀏覽器觸發的 onAlarm：對照 db.meta['alarm-schedule'] 確認名稱與 scheduledTime 吻合，
 * 擋掉已取消或重排前的舊觸發晚到。
 */
export async function handleAlarmFired(
    db: Pick<KcDb, 'meta' | 'notified' | 'transaction'>,
    alarm: AlarmHandle,
    handlers: AlarmSyncHandlers,
): Promise<void> {
    const now = (handlers.now ?? Date.now)();
    const row = await readScheduleRow(db);
    if (!row) {
        // 尚無 alarm-schedule 的舊版遺留鬧鐘沿用原本行為。
        const deckId = Number(MISSION_ALARM_RE.exec(alarm.name)?.[1]);
        if (Number.isSafeInteger(deckId) && deckId >= 1) {
            await db.notified.put({ deckId, completeAt: alarm.scheduledTime + EARLY_MS, ts: now });
        }
        await handlers.notifyNow(alarm.name);
        return;
    }

    const matched = await db.transaction('rw', db.meta, async (): Promise<ScheduledAlarmEntry | null> => {
        const current = await readScheduleRow(db);
        if (!current) return null;
        const entries = normalizeEntries(current.entries);
        const entry = entries.find(item => item.name === alarm.name);
        if (!entry || !sameAlarmTime(alarm.scheduledTime, entry.when)) return null;
        await writeScheduleEntries(db, entries.filter(item => item.name !== alarm.name), now);
        return entry;
    });

    if (!matched) return;

    if (matched.kind === 'mission') {
        const deckId = matched.deckId ?? Number(MISSION_ALARM_RE.exec(alarm.name)?.[1]);
        const completeAt = matched.completeAt ?? (matched.when + EARLY_MS);
        if (Number.isSafeInteger(deckId) && deckId >= 1 && Number.isFinite(completeAt) && completeAt > 0) {
            const done = await db.notified.get(deckId);
            if (done?.completeAt === completeAt) return;
            await db.notified.put({ deckId, completeAt, ts: now });
        }
    }

    await handlers.notifyNow(alarm.name);
}
