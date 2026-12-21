// 情報總括「資料備份」分區的行為：還原後重載失敗的回報、資料夾備份的錯誤分流、重播裁剪的確認範圍核對。
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fsa = vi.hoisted(() => ({
    fsaSupported: vi.fn(() => true),
    savedBackupDir: vi.fn(),
    pickBackupDir: vi.fn(),
    ensureRw: vi.fn(),
    writeFileTo: vi.fn(),
    fileExists: vi.fn(),
}));
vi.mock('../entrypoints/overview/fsa', () => ({
    forgetBackupDir: async () => {},
    dirName: (dir: { name: string }) => dir.name,
    ...fsa,
}));

import * as overviewLib from '../entrypoints/overview/lib';
import { backupSection } from '../entrypoints/overview/sections/backup';
import type { SectionContext } from '../entrypoints/overview/sections/types';
import { buildFullEnvelope, canRestoreBackup, replaceBackup } from '../utils/backup';
import { KcDb, db, type ReplayRow, type ResourceRow } from '../utils/db';
import { setLang, t } from '../utils/ui-i18n';
import { GameState } from '../utils/state';

// 全部不保護、不保底：任何 replay 都是可裁剪候選。
const CFG = {
    keepRecentDays: 0, keepRecentCount: 0,
    protectNewShip: false, protectCleared: false, protectEventBoss: false, protectUncleared: false,
};
const replay = (sortieKey: number): ReplayRow => ({
    sortieKey, ts: 1000 + sortieKey, world: 1, mapnum: 1, diff: 0, combined: 0, fleetnum: 1,
    fleet1: [], fleet2: [], battles: [],
} as unknown as ReplayRow);

let host: HTMLElement;
let domWindow: ReturnType<typeof parseHTML>['window'];
let store: Map<string, string>;
let aborter: AbortController;

beforeEach(async () => {
    setLang('zh-TW');
    const parsed = parseHTML('<!doctype html><html><body><div id="host"></div></body></html>');
    domWindow = parsed.window;
    host = parsed.document.getElementById('host') as unknown as HTMLElement;
    store = new Map([['kc-retention-cfg', JSON.stringify(CFG)]]);
    vi.stubGlobal('document', parsed.document);
    vi.stubGlobal('window', domWindow);
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => { store.set(key, val); },
        removeItem: (key: string) => { store.delete(key); },
    });
    aborter = new AbortController();
    Object.values(fsa).forEach(fn => fn.mockReset());
    fsa.fsaSupported.mockReturnValue(true);
    // 還原要求乾淨環境（含 events 的自動遞增游標），所以整個資料庫重建而不是清表。
    await db.delete();
    await db.open();
});

afterEach(() => {
    aborter.abort();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function createContext(overrides: Partial<SectionContext> = {}): SectionContext {
    return {
        rerender() {}, state: new GameState(), async reloadState() {}, signal: aborter.signal, ...overrides,
    };
}
async function renderBackup(overrides: Partial<SectionContext> = {}) {
    await backupSection.render(host, createContext(overrides));
}
const $ = <T extends HTMLElement>(selector: string) => host.querySelector(selector) as T;
const fire = (node: Element, type: string) => node.dispatchEvent(new domWindow.Event(type));
const statsReady = () => vi.waitFor(() => {
    expect($<HTMLElement>('#backup-retention-stat').textContent).not.toBe('');
    expect($<HTMLButtonElement>('#backup-prune').disabled).toBe(false);
});

describe('M-04 還原後的結果回報', () => {
    async function restoreWith(reloadState: () => Promise<void>) {
        await db.replays.put(replay(1));
        const json = JSON.stringify(await buildFullEnvelope(db));
        await db.delete();
        await db.open();
        await renderBackup({ reloadState });
        vi.stubGlobal('confirm', () => true);
        const input = $<HTMLInputElement>('#backup-file');
        Object.defineProperty(input, 'files', { value: [{ text: async () => json }], configurable: true });
        fire(input, 'change');
        await vi.waitFor(() => expect($<HTMLElement>('#backup-status').textContent).toMatch(/還原|匯入完成/));
        return $<HTMLElement>('#backup-status').textContent;
    }

    it('資料已提交但畫面重載失敗：提示重新整理，不顯示匯入失敗', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const text = await restoreWith(async () => { throw new Error('reload boom'); });
        expect(text).toBe(t('ov.backupRestoredReloadFailed', { n: 1 }));
        expect(await db.replays.count()).toBe(1);
    });

    it('重載成功沿用原本的完成訊息', async () => {
        expect(await restoreWith(async () => {})).toBe(t('ov.backupImported', { n: 1 }));
    });
});

describe('M-03 資料夾備份錯誤處理', () => {
    const dir = { name: 'Drive' };
    async function runFolderBackup() {
        await db.replays.put(replay(1));
        await renderBackup();
        await vi.waitFor(() => expect(fsa.savedBackupDir).toHaveBeenCalled());
        fire($('#backup-folder-run'), 'click');
    }
    const folderStatus = () => $<HTMLElement>('#backup-folder-status').textContent;

    it('權限請求拋錯：顯示錯誤，沒有未捕捉的拒絕', async () => {
        fsa.savedBackupDir.mockResolvedValue(dir);
        fsa.ensureRw.mockRejectedValue(new Error('perm boom'));
        await runFolderBackup();
        await vi.waitFor(() => expect(folderStatus()).toContain('perm boom'));
        expect(fsa.writeFileTo).not.toHaveBeenCalled();
    });

    it('讀取已存資料夾拋錯：顯示錯誤', async () => {
        fsa.savedBackupDir.mockRejectedValue(new Error('idb boom'));
        await runFolderBackup();
        await vi.waitFor(() => expect(folderStatus()).toContain('idb boom'));
    });

    it('只有 viewer.html 寫入失敗：明示備份檔已寫入', async () => {
        fsa.savedBackupDir.mockResolvedValue(dir);
        fsa.ensureRw.mockResolvedValue(true);
        fsa.fileExists.mockResolvedValue(false);
        fsa.writeFileTo.mockImplementation(async (_dir: unknown, name: string) => {
            if (name === 'viewer.html') throw new Error('viewer boom');
        });
        await runFolderBackup();
        await vi.waitFor(() => expect(folderStatus()).toContain('viewer boom'));
        const backupName = fsa.writeFileTo.mock.calls[0][1] as string;
        expect(folderStatus()).toContain(backupName);
        expect(folderStatus()).toBe(t('ov.backupViewerFailed', {
            name: 'Drive', n: 1, file: backupName, msg: 'Error: viewer boom',
        }));
    });

    it('備份檔本身寫入失敗：顯示寫入失敗，不再寫 viewer.html', async () => {
        fsa.savedBackupDir.mockResolvedValue(dir);
        fsa.ensureRw.mockResolvedValue(true);
        fsa.fileExists.mockResolvedValue(false);
        fsa.writeFileTo.mockRejectedValue(new Error('disk full'));
        await runFolderBackup();
        await vi.waitFor(() => expect(folderStatus()).toBe(t('ov.backupWriteError', { msg: 'Error: disk full' })));
        expect(fsa.writeFileTo).toHaveBeenCalledTimes(1);
    });
});

describe('M-02／L-03 重播裁剪確認與統計', () => {
    const retStatus = () => $<HTMLElement>('#backup-retention-status').textContent;
    async function clickPrune(whileConfirming: () => void) {
        const confirmSpy = vi.fn(() => { whileConfirming(); return true; });
        vi.stubGlobal('confirm', confirmSpy);
        fire($('#backup-prune'), 'click');
        await vi.waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1));
        return confirmSpy;
    }

    it('統計進行中停用按鈕，完成後啟用', async () => {
        await db.replays.bulkPut([replay(1), replay(2)]);
        await renderBackup();
        expect($<HTMLButtonElement>('#backup-prune').disabled).toBe(true);
        await statsReady();
    });

    it('確認時主鍵集合不變：刪除並更新統計', async () => {
        await db.replays.bulkPut([replay(1), replay(2)]);
        await renderBackup();
        await statsReady();
        const confirmSpy = await clickPrune(() => {});
        expect(confirmSpy).toHaveBeenCalledWith(t('ov.retPruneConfirm', { n: 2 }));
        await vi.waitFor(() => expect(retStatus()).toBe(t('ov.retPruned', { n: 2 })));
        expect(await db.replays.count()).toBe(0);
    });

    it('確認期間候選增加：中止刪除、更新統計、不再彈第二次確認', async () => {
        await db.replays.bulkPut([replay(1), replay(2)]);
        await renderBackup();
        await statsReady();
        const confirmSpy = await clickPrune(() => { void db.replays.put(replay(3)); });
        await vi.waitFor(() => expect(retStatus()).toBe(t('ov.retPruneChanged')));
        expect(await db.replays.count()).toBe(3);
        await vi.waitFor(() => expect($<HTMLElement>('#backup-retention-stat').textContent).toContain('3'));
        expect(confirmSpy).toHaveBeenCalledTimes(1);
    });

    it('確認期間數量相同但主鍵不同：同樣中止', async () => {
        await db.replays.bulkPut([replay(1), replay(2)]);
        await renderBackup();
        await statsReady();
        await clickPrune(() => { void db.replays.delete(2); void db.replays.put(replay(5)); });
        await vi.waitFor(() => expect(retStatus()).toBe(t('ov.retPruneChanged')));
        expect(await db.replays.count()).toBe(2);
    });

    it('候選變成空集合：只顯示無可刪除', async () => {
        await db.replays.bulkPut([replay(1), replay(2)]);
        await renderBackup();
        await statsReady();
        await clickPrune(() => { void db.replays.clear(); });
        await vi.waitFor(() => expect(retStatus()).toBe(t('ov.retPruneCancelled')));
    });

    it('候選只減少（皆已確認）：只刪現存的', async () => {
        await db.replays.bulkPut([replay(1), replay(2)]);
        await renderBackup();
        await statsReady();
        await clickPrune(() => { void db.replays.delete(2); });
        await vi.waitFor(() => expect(retStatus()).toBe(t('ov.retPruned', { n: 1 })));
        expect(await db.replays.count()).toBe(0);
    });

    it('戰鬥結算的即時通知會刷新統計（合併成一次）；無關路徑不刷新', async () => {
        let notify!: (paths: readonly string[]) => void;
        await db.replays.put(replay(1));
        await renderBackup({ onStateChange: fn => { notify = fn; } });
        await statsReady();
        const stat = () => $<HTMLElement>('#backup-retention-stat').textContent;
        expect(stat()).toContain('1');

        await db.replays.put(replay(2));
        notify(['api_port/port']);
        await new Promise(resolve => setTimeout(resolve, 700));
        expect(stat()).not.toContain('2');

        notify(['api_req_sortie/battleresult']);
        notify(['api_req_sortie/battleresult']);
        expect($<HTMLButtonElement>('#backup-prune').disabled).toBe(true);
        await vi.waitFor(() => expect(stat()).toBe(t('ov.retStat', { total: 2, keep: 0, prune: 2, size: '0.00' })));
    });
});

describe('viewer.html 獨立下載與已有資料停用匯入防呆', () => {
    it('無 FSA（Firefox）時仍可點擊下載 viewer.html 離線提取器', async () => {
        fsa.fsaSupported.mockReturnValue(false);
        const downloadSpy = vi.spyOn(overviewLib, 'downloadText').mockImplementation(() => {});
        await renderBackup();

        const viewerBtn = $<HTMLButtonElement>('#backup-viewer');
        expect(viewerBtn).toBeTruthy();
        fire(viewerBtn, 'click');

        expect(downloadSpy).toHaveBeenCalledTimes(1);
        expect(downloadSpy.mock.calls[0][0]).toBe('viewer.html');
        expect(downloadSpy.mock.calls[0][1]).toContain('艦隊重播提取器');
        expect(downloadSpy.mock.calls[0][2]).toBe('text/html');
        expect($<HTMLElement>('#backup-status').textContent).toBe(
            t('ov.backupViewerDownloaded', { file: 'viewer.html' }),
        );
    });

    it('乾淨環境載入後啟用匯入按鈕，完成還原後自動停用並顯示常駐鎖定提示', async () => {
        await db.replays.put(replay(1));
        const json = JSON.stringify(await buildFullEnvelope(db));
        await db.delete();
        await db.open();

        await renderBackup();
        const importBtn = $<HTMLButtonElement>('#backup-import');
        const lockEl = $<HTMLElement>('#backup-import-lock');
        await vi.waitFor(() => expect(importBtn.disabled).toBe(false));
        expect(lockEl.hidden).toBe(true);

        vi.stubGlobal('confirm', () => true);
        const input = $<HTMLInputElement>('#backup-file');
        Object.defineProperty(input, 'files', { value: [{ text: async () => json }], configurable: true });
        fire(input, 'change');

        await vi.waitFor(() => expect($<HTMLElement>('#backup-status').textContent).toBe(t('ov.backupImported', { n: 1 })));
        await vi.waitFor(() => expect(importBtn.disabled).toBe(true));
        expect(lockEl.hidden).toBe(false);
        expect(lockEl.textContent).toBe(t('ov.backupImportLocked'));
    });

    it('已有資料時停用匯入並顯示常駐提示，按匯出不會洗掉常駐提示', async () => {
        await db.replays.put(replay(1));
        const downloadSpy = vi.spyOn(overviewLib, 'downloadText').mockImplementation(() => {});
        await renderBackup();

        const importBtn = $<HTMLButtonElement>('#backup-import');
        const lockEl = $<HTMLElement>('#backup-import-lock');
        await vi.waitFor(() => {
            expect(importBtn.disabled).toBe(true);
            expect(lockEl.hidden).toBe(false);
        });
        expect(lockEl.textContent).toBe(t('ov.backupImportLocked'));

        const fileClickSpy = vi.spyOn($<HTMLInputElement>('#backup-file'), 'click');
        fire(importBtn, 'click');
        expect(fileClickSpy).not.toHaveBeenCalled();

        fire($('#backup-export'), 'click');
        await vi.waitFor(() => expect(downloadSpy).toHaveBeenCalledTimes(1));
        expect(lockEl.hidden).toBe(false);
        expect(lockEl.textContent).toBe(t('ov.backupImportLocked'));
    });

    it('原本乾淨環境收到新封包通知且 DB 已有資料時即時停用匯入', async () => {
        let notify!: (paths: readonly string[]) => void;
        await renderBackup({ onStateChange: fn => { notify = fn; } });

        const importBtn = $<HTMLButtonElement>('#backup-import');
        const lockEl = $<HTMLElement>('#backup-import-lock');
        await vi.waitFor(() => expect(importBtn.disabled).toBe(false));
        expect(lockEl.hidden).toBe(true);

        await db.events.add({ ts: 1000, path: 'api_port/port', api: {}, req: {} });
        notify(['api_port/port']);

        await vi.waitFor(() => expect(importBtn.disabled).toBe(true));
        expect(lockEl.hidden).toBe(false);
        expect(lockEl.textContent).toBe(t('ov.backupImportLocked'));
    });

    it('canRestoreBackup() 對齊乾淨環境、白名單 meta 與拆檔半途狀態', async () => {
        expect(await canRestoreBackup(db)).toBe(true);

        await db.meta.put({ key: 'game-page', muted: true, updatedAt: 1000 });
        await db.meta.put({ key: 'alarm-schedule', entries: [], updatedAt: 1000 });
        expect(await canRestoreBackup(db)).toBe(true);

        await db.meta.put({
            key: 'backup-restore',
            importedRestore: true,
            importedReplays: false,
            highestSourceEventId: 10,
            nextEventId: 11,
            updatedAt: 1000,
        });
        expect(await canRestoreBackup(db)).toBe(true);

        await db.replays.put(replay(1));
        expect(await canRestoreBackup(db)).toBe(false);

        await db.delete();
        await db.open();
        await db.meta.put({
            key: 'backup-restore',
            importedRestore: true,
            importedReplays: true,
            highestSourceEventId: 10,
            nextEventId: 11,
            updatedAt: 1000,
        });
        expect(await canRestoreBackup(db)).toBe(false);

        await db.delete();
        await db.open();
        await db.meta.put({ key: 'projection', version: 3, throughEventId: 1, updatedAt: 1000 });
        expect(await canRestoreBackup(db)).toBe(false);

        await db.delete();
        await db.open();
        await db.notified.put({ deckId: 2, completeAt: 2000, ts: 1000 });
        expect(await canRestoreBackup(db)).toBe(false);
    });
});

describe('覆蓋還原（replaceBackup 與雙邊比對對話框）', () => {
    async function buildSampleEnvelope(opts: {
        exportedAt: number;
        replays?: ReplayRow[];
        resources?: ResourceRow[];
    }) {
        const tmp = new KcDb(`kc-backup-sample-${Math.random().toString(36).slice(2)}`);
        await tmp.open();
        try {
            if (opts.replays?.length) await tmp.replays.bulkPut(opts.replays);
            if (opts.resources?.length) await tmp.resources.bulkPut(opts.resources);
            const env = await buildFullEnvelope(tmp);
            return { ...env, exportedAt: opts.exportedAt };
        } finally {
            tmp.close();
            await tmp.delete();
        }
    }

    it('replaceBackup 清空舊資料、保留 game-page、重設 alarm-schedule 並維持 events 序號遞增', async () => {
        // 先建立一個較高的本機 generator（超過新備份 highestEventId）
        for (let i = 0; i < 5; i++) {
            await db.events.add({ ts: 5000 + i, path: 'api_port/port', api: {}, req: {} });
        }
        await db.notified.put({ deckId: 2, completeAt: 9000, ts: 5000 });
        await db.replays.put(replay(99));
        await db.meta.put({ key: 'game-page', muted: true, lang: 'ja', updatedAt: 5000 });
        await db.meta.put({ key: 'projection', version: 3, throughEventId: 5, updatedAt: 5000 });
        await db.meta.put({ key: 'cond-phase', phase: [[0, 1000]], throughPortTs: 5000, updatedAt: 5000 });
        await db.meta.put({ key: 'post-process-skips', entries: [], updatedAt: 5000 });
        await db.meta.put({
            key: 'alarm-schedule',
            entries: [{ name: 'old-alarm', kind: 'ndock', when: 999999, dockId: 1 }],
            updatedAt: 5000,
        });

        // 來源備份（highestEventId = 2 < 本機目前 generator 6）
        const incoming = await buildSampleEnvelope({
            exportedAt: 8000,
            replays: [replay(10)],
            resources: [{ eventId: 2, ts: 8000, m: [100, 100, 100, 100, 1, 1, 1, 1] }],
        });
        await replaceBackup(db, incoming);

        expect(await db.events.count()).toBe(0);
        expect(await db.notified.count()).toBe(0);
        expect((await db.replays.toArray()).map(r => r.sortieKey)).toEqual([10]);
        expect(await db.meta.get('game-page')).toMatchObject({ key: 'game-page', muted: true, lang: 'ja' });
        expect(await db.meta.get('projection')).toBeUndefined();
        expect(await db.meta.get('cond-phase')).toBeUndefined();
        expect(await db.meta.get('post-process-skips')).toBeUndefined();
        expect(await db.meta.get('alarm-schedule')).toMatchObject({ key: 'alarm-schedule', entries: [] });

        // 下一筆新事件 id 必須高於舊 generator（> 6），且高於新備份來源（> 2）
        const nextId = await db.events.add({ ts: 9000, path: 'api_port/port', api: {}, req: {} });
        expect(nextId).toBeGreaterThan(6);

        // 再測另一個方向：新備份 highestEventId = 500 > 本機目前 generator
        const higherIncoming = await buildSampleEnvelope({
            exportedAt: 10000,
            replays: [replay(20)],
            resources: [{ eventId: 500, ts: 10000, m: [200, 200, 200, 200, 1, 1, 1, 1] }],
        });
        await replaceBackup(db, higherIncoming);
        const nextAfterHigher = await db.events.add({ ts: 11000, path: 'api_port/port', api: {}, req: {} });
        expect(nextAfterHigher).toBeGreaterThan(500);
    });

    it('replaceBackup 拒絕空備份／單獨拆檔且交易失敗時完整回滾保留原資料', async () => {
        await db.replays.put(replay(7));
        const emptyEnv = await buildSampleEnvelope({ exportedAt: 1000 });
        await expect(replaceBackup(db, emptyEnv)).rejects.toThrow();
        await expect(replaceBackup(db, { schemaVersion: 5, kind: 'restore', exportedAt: 1000, tables: { snapshot: [] } })).rejects.toThrow();
        expect((await db.replays.toArray()).map(r => r.sortieKey)).toEqual([7]);

        // 模擬寫入新表途中拋錯，必須回滾保留原本的 replay(7)
        const validEnv = await buildSampleEnvelope({ exportedAt: 2000, replays: [replay(99)] });
        const spy = vi.spyOn(db.replays, 'bulkPut').mockRejectedValueOnce(new Error('write boom'));
        await expect(replaceBackup(db, validEnv)).rejects.toThrow('write boom');
        spy.mockRestore();
        expect((await db.replays.toArray()).map(r => r.sortieKey)).toEqual([7]);
    });

    it('UI：乾淨環境隱藏覆蓋按鈕；非空環境選檔後顯示雙邊比對與警告，取消不動資料', async () => {
        await renderBackup();
        const replaceBtn = $<HTMLButtonElement>('#backup-replace');
        await vi.waitFor(() => expect($<HTMLButtonElement>('#backup-import').disabled).toBe(false));
        expect(replaceBtn.hidden).toBe(true);

        // 本機存入 2 筆（含較新時間戳 9000），準備匯入只有 1 筆且較舊（5000）的備份
        const incoming = JSON.stringify(await buildSampleEnvelope({
            exportedAt: 5500,
            replays: [{ ...replay(10), ts: 5000 }],
        }));
        await db.replays.bulkPut([replay(1), { ...replay(2), ts: 9000 }]);
        await renderBackup();
        await vi.waitFor(() => expect($<HTMLButtonElement>('#backup-replace').hidden).toBe(false));

        const replaceInput = $<HTMLInputElement>('#backup-replace-file');
        Object.defineProperty(replaceInput, 'files', { value: [{ text: async () => incoming }], configurable: true });
        fire(replaceInput, 'change');

        const dialog = $<HTMLDialogElement>('#backup-replace-dialog');
        await vi.waitFor(() => expect(dialog.hasAttribute('open')).toBe(true));
        expect($<HTMLElement>('#bk-rep-local-stats').textContent).toContain('2');
        expect($<HTMLElement>('#bk-rep-inc-stats').textContent).toContain('1');
        expect($<HTMLElement>('#bk-rep-warn').hidden).toBe(false);
        expect($<HTMLInputElement>('#backup-replace-safety').checked).toBe(true);

        fire($('#backup-replace-cancel'), 'click');
        expect(dialog.hasAttribute('open')).toBe(false);
        expect(await db.replays.count()).toBe(2);
    });

    it('UI：確認覆蓋時預設先下載安全備份再覆蓋，若安全備份下載失敗則中止且不動資料', async () => {
        const incoming = JSON.stringify(await buildSampleEnvelope({
            exportedAt: 8000,
            replays: [{ ...replay(2), ts: 7000 }, { ...replay(3), ts: 8000 }],
        }));
        const secondIncoming = JSON.stringify(await buildSampleEnvelope({
            exportedAt: 9500,
            replays: [{ ...replay(4), ts: 9500 }],
        }));
        await db.replays.put({ ...replay(1), ts: 3000 });
        const downloadSpy = vi.spyOn(overviewLib, 'downloadText').mockImplementation(() => {
            throw new Error('download blocked');
        });
        const reloadState = vi.fn().mockResolvedValue(undefined);
        await renderBackup({ reloadState });
        await vi.waitFor(() => expect($<HTMLButtonElement>('#backup-replace').hidden).toBe(false));

        const replaceInput = $<HTMLInputElement>('#backup-replace-file');
        Object.defineProperty(replaceInput, 'files', { value: [{ text: async () => incoming }], configurable: true });
        fire(replaceInput, 'change');

        await vi.waitFor(() => expect($<HTMLDialogElement>('#backup-replace-dialog').hasAttribute('open')).toBe(true));
        // 備份比本機新且筆數更多：不顯示警告
        expect($<HTMLElement>('#bk-rep-warn').hidden).toBe(true);

        // 下載失敗時應中止，資料仍為舊的 replay(1)
        fire($('#backup-replace-confirm'), 'click');
        await vi.waitFor(() => expect($<HTMLElement>('#backup-status').textContent).toContain('download blocked'));
        expect((await db.replays.toArray()).map(r => r.sortieKey)).toEqual([1]);

        // 下載成功後，先輸出 kanmusu-before-replace-*.json 再完成覆蓋與重載
        downloadSpy.mockImplementation(() => {});
        fire(replaceInput, 'change');
        await vi.waitFor(() => expect($<HTMLDialogElement>('#backup-replace-dialog').hasAttribute('open')).toBe(true));
        fire($('#backup-replace-confirm'), 'click');

        await vi.waitFor(() => expect(reloadState).toHaveBeenCalledTimes(1));
        expect(downloadSpy).toHaveBeenCalledTimes(2);
        expect(downloadSpy.mock.calls[1][0]).toMatch(/^kanmusu-before-replace-\d{4}-\d{2}-\d{2}-\d{6}\.json$/);
        expect((await db.replays.toArray()).map(r => r.sortieKey)).toEqual([2, 3]);
        expect($<HTMLElement>('#backup-status').textContent).toContain(downloadSpy.mock.calls[1][0]);

        // 取消勾選安全備份時，不下載直接覆蓋
        Object.defineProperty(replaceInput, 'files', { value: [{ text: async () => secondIncoming }], configurable: true });
        fire(replaceInput, 'change');
        await vi.waitFor(() => expect($<HTMLDialogElement>('#backup-replace-dialog').hasAttribute('open')).toBe(true));
        $<HTMLInputElement>('#backup-replace-safety').checked = false;
        fire($('#backup-replace-confirm'), 'click');
        await vi.waitFor(() => expect(reloadState).toHaveBeenCalledTimes(2));
        expect(downloadSpy).toHaveBeenCalledTimes(2);
        expect((await db.replays.toArray()).map(r => r.sortieKey)).toEqual([4]);
    });
});
