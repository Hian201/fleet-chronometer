// 情報總括「資料備份」分區的行為：還原後重載失敗的回報、資料夾備份的錯誤分流、重播裁剪的確認範圍核對。
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fsa = vi.hoisted(() => ({
    savedBackupDir: vi.fn(),
    pickBackupDir: vi.fn(),
    ensureRw: vi.fn(),
    writeFileTo: vi.fn(),
    fileExists: vi.fn(),
}));
vi.mock('../entrypoints/overview/fsa', () => ({
    fsaSupported: () => true,
    forgetBackupDir: async () => {},
    dirName: (dir: { name: string }) => dir.name,
    ...fsa,
}));

import { backupSection } from '../entrypoints/overview/sections/backup';
import type { SectionContext } from '../entrypoints/overview/sections/types';
import { buildFullEnvelope, parseBackupJson } from '../utils/backup';
import { db, type ReplayRow } from '../utils/db';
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
    // 還原要求乾淨環境（含 events 的自動遞增游標），所以整個資料庫重建而不是清表。
    await db.delete();
    await db.open();
});

afterEach(() => {
    aborter.abort();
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
