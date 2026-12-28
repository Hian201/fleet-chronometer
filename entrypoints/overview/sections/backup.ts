// 資料備份與還原：真正「可還原」的結構化 JSON 匯出/匯入，跟 llm.ts 的完整報告
// （Markdown，設計給人/LLM 讀、近期紀錄節錄、不可逆解析）是完全不同性質的東西。
//
// 現行備份是一個完整檔：snapshot／各種紀錄摘要／**replays 原始戰鬥封包**一起匯出。
// sorties 只有摘要，沒有 replay 就無法重建出擊時編成、逐節點戰鬥、支援與基地航空隊；
// 因此完整檔是唯一的預設還原路徑；檔案大小由明確的重播保留規則管理。
//
// 仍支援 legacy 的 kanmusu-restore.json + kanmusu-replays.json 配對匯入；核心會先在
// 記憶體驗證並合併，最後以一個 IndexedDB transaction 寫入，缺任一檔不會留下半套資料。
// 刻意不含：db.events（原始封包日誌，本就設計成會被裁剪，db.snapshot 已是重建現狀的
// 最小子集）與語言／主題等顯示偏好。任務導覽的釘選／人工完成與改修裝備釘選會隨完整檔往返。
//
// 資料夾備份（FSA）：把完整備份檔＋離線提取器 viewer.html 一次寫進使用者選定的資料夾
// （可指向 Google Drive Desktop／WebDAV 掛載磁碟等同步夾），上雲同步交給桌面同步客戶端，
// 擴充零新權限（見 fsa.ts 的權限說明）。無 FSA 支援的瀏覽器退回純下載。
import type { OverviewSection } from './types';
import { db } from '@/utils/db';
import {
    BackupDestinationError, BackupValidationError, backupFileName, buildFullEnvelope, canRestoreBackup,
    combineBackupEnvelopes, countBackupRecords, isEmptyBackup, parseBackupJson, replaceBackup, restoreBackup,
    safetyBackupFileName, summarizeBackupTables, unusedBackupFileName,
    type BackupSummary, type ValidatedBackupEnvelope,
} from '@/utils/backup';
import { t } from '@/utils/ui-i18n';
import { esc, downloadText, fmtTs } from '../lib';
import { fsaSupported, pickBackupDir, savedBackupDir, forgetBackupDir, ensureRw, dirName, writeFileTo, fileExists } from '../fsa';
import { viewerHtml } from '../viewer-html';
import { computePrunableKeys, DEFAULT_RETENTION, type RetentionConfig } from '@/utils/retention';
import type { GameState } from '@/utils/state';
import { setHtml } from '@/utils/safe-html';

const RETENTION_CFG_KEY = 'kc-retention-cfg';

function loadRetentionCfg(): RetentionConfig {
    try {
        const raw = localStorage.getItem(RETENTION_CFG_KEY);
        if (raw) return { ...DEFAULT_RETENTION, ...JSON.parse(raw) };
    } catch { /* 壞值退回預設 */ }
    return { ...DEFAULT_RETENTION };
}
function saveRetentionCfg(cfg: RetentionConfig) {
    localStorage.setItem(RETENTION_CFG_KEY, JSON.stringify(cfg));
}

// 目前尚未通關的海域（來自當前 GameState 量表）——保留規則「攻略中全保護」用。
// 只納入「仍有作用中量表且未擊破」的圖；gaugeType 0 或已擊破者不算未通關。
function unclearedMapsOf(state: GameState): Set<string> {
    const s = new Set<string>();
    for (const [id, g] of state.mapGauges) {
        const broken = g.cleared
            || (g.gaugeType === 2 && g.maxHp > 0 && g.nowHp === 0)
            || (g.gaugeType === 1 && g.requiredDefeatCount > 0 && g.defeatCount >= g.requiredDefeatCount);
        if (!broken && g.gaugeType > 0) s.add(`${Math.floor(id / 10)}-${id % 10}`);
    }
    return s;
}

const VIEWER_FILE = 'viewer.html';
const RETENTION_DEBOUNCE_MS = 400;

export const backupSection: OverviewSection = {
    id: 'backup',
    titleKey: 'ov.backup',
    render(el, ctx) {
        const folderBlock = fsaSupported() ? `
            <h3 class="ov-subhead">${esc(t('ov.backupFolderTitle'))}</h3>
            <p class="ov-note">${esc(t('ov.backupFolderIntro'))}</p>
            <div class="ov-toolbar">
                <button class="ov-btn" id="backup-pick">${esc(t('ov.backupPickFolder'))}</button>
                <button class="ov-btn" id="backup-folder-run">${esc(t('ov.backupToFolder'))}</button>
                <button class="ov-btn" id="backup-forget">${esc(t('ov.backupForgetFolder'))}</button>
            </div>
            <p id="backup-folder-status" class="ov-note dim"></p>`
            : `<p class="ov-note dim">${esc(t('ov.backupNoFsa'))}</p>`;

        setHtml(el, `
            <p class="ov-note">${esc(t('ov.backupIntro'))}</p>
            ${folderBlock}
            <h3 class="ov-subhead">${esc(t('ov.backupFileTitle'))}</h3>
            <p class="ov-note dim">${esc(t('ov.backupFileIntro'))}</p>
            <div class="ov-toolbar">
                <button class="ov-btn" id="backup-export">${esc(t('ov.backupExport'))}</button>
                <button class="ov-btn" id="backup-viewer">${esc(t('ov.backupViewerDownload'))}</button>
                <button class="ov-btn" id="backup-import" disabled>${esc(t('ov.backupImport'))}</button>
                <button class="ov-btn danger" id="backup-replace" hidden>${esc(t('ov.backupReplace'))}</button>
                <input type="file" id="backup-file" accept="application/json,.json" multiple style="display:none">
                <input type="file" id="backup-replace-file" accept="application/json,.json" multiple style="display:none">
            </div>
            <p id="backup-import-lock" class="ov-note dim" hidden></p>
            <p id="backup-status" class="ov-note dim"></p>

            <dialog class="bk-replace-dialog" id="backup-replace-dialog" aria-labelledby="backup-replace-title">
                <h3 class="bk-replace-title" id="backup-replace-title">${esc(t('ov.backupReplaceTitle'))}</h3>
                <p class="ov-note dim">${esc(t('ov.backupReplaceNote'))}</p>
                <div class="bk-replace-grid">
                    <div class="bk-replace-card">
                        <h4>${esc(t('ov.backupReplaceLocal'))}</h4>
                        <p id="bk-rep-local-stats"></p>
                        <p class="dim" id="bk-rep-local-latest"></p>
                    </div>
                    <div class="bk-replace-card">
                        <h4>${esc(t('ov.backupReplaceIncoming'))}</h4>
                        <p id="bk-rep-inc-stats"></p>
                        <p class="dim" id="bk-rep-inc-latest"></p>
                        <p class="dim" id="bk-rep-inc-exported"></p>
                    </div>
                </div>
                <p class="bk-replace-warn" id="bk-rep-warn" hidden>${esc(t('ov.backupReplaceWarn'))}</p>
                <label class="bk-replace-check" id="bk-rep-safety-wrap">
                    <input type="checkbox" id="backup-replace-safety" checked>
                    <span>${esc(t('ov.backupReplaceSafetyCheck'))}</span>
                </label>
                <div class="bk-replace-actions">
                    <button class="ov-btn" id="backup-replace-cancel" type="button">${esc(t('ov.backupReplaceCancel'))}</button>
                    <button class="ov-btn danger" id="backup-replace-confirm" type="button">${esc(t('ov.backupReplaceConfirm'))}</button>
                </div>
            </dialog>

            <h3 class="ov-subhead">${esc(t('ov.retentionTitle'))}</h3>
            <p class="ov-note dim">${esc(t('ov.retentionIntro'))}</p>
            <div class="ov-retention" id="backup-retention">
                <label><input type="checkbox" data-rc="protectNewShip"> ${esc(t('ov.retNewShip'))}</label>
                <label><input type="checkbox" data-rc="protectCleared"> ${esc(t('ov.retCleared'))}</label>
                <label><input type="checkbox" data-rc="protectEventBoss"> ${esc(t('ov.retEventBoss'))}</label>
                <label><input type="checkbox" data-rc="protectUncleared"> ${esc(t('ov.retUncleared'))}</label>
                <label class="num">${esc(t('ov.retDays'))} <input type="number" min="0" data-rc="keepRecentDays"></label>
                <label class="num">${esc(t('ov.retCount'))} <input type="number" min="0" data-rc="keepRecentCount"></label>
            </div>
            <p id="backup-retention-stat" class="ov-note"></p>
            <div class="ov-toolbar">
                <button class="ov-btn danger" id="backup-prune">${esc(t('ov.retPrune'))}</button>
            </div>
            <p id="backup-retention-status" class="ov-note dim"></p>`);

        const status = el.querySelector<HTMLElement>('#backup-status')!;
        const importLock = el.querySelector<HTMLElement>('#backup-import-lock')!;
        const importBtn = el.querySelector<HTMLButtonElement>('#backup-import')!;
        const replaceBtn = el.querySelector<HTMLButtonElement>('#backup-replace')!;
        const fileInput = el.querySelector<HTMLInputElement>('#backup-file')!;
        const replaceFileInput = el.querySelector<HTMLInputElement>('#backup-replace-file')!;
        const replaceDialog = el.querySelector<HTMLDialogElement>('#backup-replace-dialog')!;
        const replaceSafetyWrap = el.querySelector<HTMLElement>('#bk-rep-safety-wrap')!;
        const replaceSafetyCheck = el.querySelector<HTMLInputElement>('#backup-replace-safety')!;
        const replaceWarnEl = el.querySelector<HTMLElement>('#bk-rep-warn')!;
        const replaceConfirmBtn = el.querySelector<HTMLButtonElement>('#backup-replace-confirm')!;
        // legacy split 備份可在兩次檔案選擇中配對；只留在本頁記憶體，湊齊前絕不碰 DB。
        let pendingLegacySplit: ValidatedBackupEnvelope | undefined;
        let pendingReplaceEnv: ValidatedBackupEnvelope | undefined;
        let importing = false;
        let importCheckSeq = 0;

        // 已有本機資料或還原完成後立即鎖住匯入按鈕，避免在非空環境選檔後才失敗；同時切換「覆蓋還原」按鈕。
        const refreshImportState = async () => {
            const seq = ++importCheckSeq;
            try {
                const allowed = await canRestoreBackup(db);
                if (seq !== importCheckSeq || ctx.signal?.aborted || !el.isConnected) return;
                if (allowed) {
                    importBtn.disabled = importing;
                    importLock.hidden = true;
                    importLock.textContent = '';
                    replaceBtn.hidden = true;
                    replaceBtn.disabled = true;
                } else {
                    importBtn.disabled = true;
                    importLock.hidden = false;
                    importLock.textContent = t('ov.backupImportLocked');
                    replaceBtn.hidden = false;
                    replaceBtn.disabled = importing;
                }
            } catch (e) {
                if (seq !== importCheckSeq || ctx.signal?.aborted || !el.isConnected) return;
                importBtn.disabled = true;
                importLock.hidden = false;
                importLock.textContent = t('ov.backupImportError', { msg: String(e) });
                replaceBtn.hidden = false;
                replaceBtn.disabled = true;
            }
        };
        void refreshImportState();

        // ── 檔案匯出（fallback／單檔下載）──
        // 匯出期間停用按鈕：整庫讀取要一段時間，連點會重複下載。
        const exportBtn = el.querySelector<HTMLButtonElement>('#backup-export')!;
        exportBtn.addEventListener('click', async () => {
            if (exportBtn.disabled) return;
            exportBtn.disabled = true;
            try {
                const env = await buildFullEnvelope(db);
                if (isEmptyBackup(env.tables, env.questFlow)) {
                    status.textContent = t('ov.backupEmptyRefuse');
                    return;
                }
                const file = backupFileName(env.exportedAt);
                downloadText(file, JSON.stringify(env), 'application/json');
                status.textContent = t('ov.backupExported', { n: countBackupRecords(env.tables), file });
            } catch (e) {
                status.textContent = t('ov.backupWriteError', { msg: String(e) });
            } finally {
                exportBtn.disabled = false;
            }
        });

        el.querySelector('#backup-viewer')!.addEventListener('click', () => {
            try {
                downloadText(VIEWER_FILE, viewerHtml(), 'text/html');
                status.textContent = t('ov.backupViewerDownloaded', { file: VIEWER_FILE });
            } catch (e) {
                status.textContent = t('ov.backupWriteError', { msg: String(e) });
            }
        });

        // ── 資料夾備份（FSA）──
        if (fsaSupported()) {
            const folderStatus = el.querySelector<HTMLElement>('#backup-folder-status')!;
            const refreshFolderLabel = async () => {
                try {
                    const dir = await savedBackupDir();
                    folderStatus.textContent = dir
                        ? t('ov.backupFolderCurrent', { name: dirName(dir) })
                        : t('ov.backupFolderNone');
                } catch (e) {
                    folderStatus.textContent = t('ov.backupWriteError', { msg: String(e) });
                }
            };
            void refreshFolderLabel();

            el.querySelector('#backup-pick')!.addEventListener('click', async () => {
                try {
                    await pickBackupDir();
                    await refreshFolderLabel();
                } catch { /* 使用者取消選取，靜默 */ }
            });
            el.querySelector('#backup-forget')!.addEventListener('click', async () => {
                await forgetBackupDir();
                await refreshFolderLabel();
            });
            // 寫入期間停用按鈕：連點會在同一個時間點各挑一次檔名，後寫的蓋掉先寫的。
            const folderRunBtn = el.querySelector<HTMLButtonElement>('#backup-folder-run')!;
            folderRunBtn.addEventListener('click', async () => {
                if (folderRunBtn.disabled) return;
                folderRunBtn.disabled = true;
                try { await runFolderBackup(); } finally { folderRunBtn.disabled = false; }
            });
            const runFolderBackup = async () => {
                let backup;
                try {
                    backup = await buildFullEnvelope(db);
                } catch (e) {
                    folderStatus.textContent = t('ov.backupWriteError', { msg: String(e) });
                    return;
                }
                if (isEmptyBackup(backup.tables, backup.questFlow)) {
                    folderStatus.textContent = t('ov.backupEmptyRefuse');
                    return;
                }
                let dir: Awaited<ReturnType<typeof savedBackupDir>>;
                try {
                    dir = await savedBackupDir();
                    if (!dir) {
                        try { dir = await pickBackupDir(); } catch { return; }   // 使用者取消選取，靜默
                    }
                    if (!(await ensureRw(dir))) { folderStatus.textContent = t('ov.backupFolderDenied'); return; }
                } catch (e) {
                    folderStatus.textContent = t('ov.backupWriteError', { msg: String(e) });
                    return;
                }
                const target = dir;
                folderStatus.textContent = t('ov.backupWriting');
                const total = countBackupRecords(backup.tables);
                let file: string;
                try {
                    file = await unusedBackupFileName(
                        backup.exportedAt,
                        name => fileExists(target, name),
                    );
                    await writeFileTo(target, file, JSON.stringify(backup));
                } catch (e) {
                    folderStatus.textContent = t('ov.backupWriteError', { msg: String(e) });
                    return;
                }
                // 備份檔已落地；viewer.html 只是離線提取器，失敗要明說備份本身沒問題。
                try {
                    await writeFileTo(target, VIEWER_FILE, viewerHtml());
                    folderStatus.textContent = t('ov.backupWrittenTo', { name: dirName(target), n: total, file });
                } catch (e) {
                    folderStatus.textContent = t('ov.backupViewerFailed', {
                        name: dirName(target), n: total, file, msg: String(e),
                    });
                }
            };
        }

        // ── 匯入（v6 full 單檔；v1 legacy-full；v2–v5 legacy split）──
        importBtn.addEventListener('click', () => {
            if (!importBtn.disabled) fileInput.click();
        });
        fileInput.addEventListener('change', async () => {
            const files = [...(fileInput.files ?? [])];
            fileInput.value = '';   // 允許使用者連續選同一個檔案也能再次觸發 change
            if (!files.length) return;

            let parsed: ValidatedBackupEnvelope[];
            try {
                // 不可信的 JSON 先逐檔完整驗證；尚未配對的 split 檔只會留在記憶體。
                parsed = await Promise.all(files.map(async file =>
                    parseBackupJson(await file.text()),
                ));
            } catch (e) {
                status.textContent = e instanceof BackupValidationError
                    ? t('ov.backupBadFile')
                    : t('ov.backupImportError', { msg: e instanceof Error ? e.message : String(e) });
                return;
            }

            let env: ValidatedBackupEnvelope;
            const isLegacySplit = (candidate: ValidatedBackupEnvelope) =>
                candidate.kind === 'restore' || candidate.kind === 'replays';

            if (parsed.length === 1 && isLegacySplit(parsed[0])) {
                if (!pendingLegacySplit) {
                    pendingLegacySplit = parsed[0];
                    status.textContent = t('ov.backupNeedComplement');
                    return;
                }

                try {
                    // 只有 restore + replays 的正確一對能通過；完成後才繼續確認與 transaction。
                    env = combineBackupEnvelopes([pendingLegacySplit, parsed[0]]);
                    pendingLegacySplit = undefined;
                } catch (e) {
                    // 同類型、跨備份或其他錯配不可讓暫存檔殘留，下一次從頭開始。
                    pendingLegacySplit = undefined;
                    status.textContent = e instanceof BackupValidationError
                        ? t('ov.backupBadFile')
                        : t('ov.backupImportError', { msg: e instanceof Error ? e.message : String(e) });
                    return;
                }
            } else {
                // 已暫存一份 split 檔時，下一次必須只選它的配對檔，避免把三份來源混在一起。
                if (pendingLegacySplit) {
                    pendingLegacySplit = undefined;
                    status.textContent = t('ov.backupBadFile');
                    return;
                }
                try {
                    // 同次選到 split 檔時由核心合併為完整 v6 envelope；單獨 split 會被拒絕。
                    env = combineBackupEnvelopes(parsed);
                } catch (e) {
                    status.textContent = e instanceof BackupValidationError
                        ? t('ov.backupBadFile')
                        : t('ov.backupImportError', { msg: e instanceof Error ? e.message : String(e) });
                    return;
                }
            }

            const total = countBackupRecords(env.tables);
            if (!confirm(t('ov.backupConfirm', { n: total, date: fmtTs(env.exportedAt ?? 0) }))) return;

            importing = true;
            importBtn.disabled = true;
            status.textContent = t('ov.backupImporting');
            try {
                await restoreBackup(db, env);
            } catch (e) {
                if (e instanceof BackupDestinationError) {
                    status.textContent = t('ov.backupDestinationNotEmpty');
                } else if (e instanceof BackupValidationError) {
                    status.textContent = t('ov.backupBadFile');
                } else {
                    status.textContent = t('ov.backupImportError', { msg: String(e) });
                }
                return;
            } finally {
                importing = false;
                void refreshImportState();
            }
            // 資料已提交：畫面重載失敗不是匯入失敗，不能讓使用者重送備份（目的地已非空會被拒）。
            let reloaded = true;
            try {
                await ctx.reloadState();
            } catch (e) {
                reloaded = false;
                console.error('[overview] 還原後重載遊戲狀態失敗', e);
            }
            void refreshRetention();   // 還原換掉整批 replays，統計列要跟著更新
            status.textContent = reloaded
                ? t('ov.backupImported', { n: total })
                : t('ov.backupRestoredReloadFailed', { n: total });
        });

        // ── 覆蓋還原（跨機／跨瀏覽器接力用：先驗證與雙邊比對，預設下載安全備份，再原子替換）──
        const formatStats = (summary: BackupSummary) => t('ov.backupReplaceStats', {
            n: summary.totalRecords,
            sorties: summary.sorties,
            expeditions: summary.expeditions,
            replays: summary.replays,
        });
        const closeReplaceDialog = () => {
            if (typeof replaceDialog.close === 'function' && replaceDialog.hasAttribute('open')) {
                replaceDialog.close();
            }
            replaceDialog.removeAttribute('open');
        };
        const openReplaceDialog = () => {
            if (typeof replaceDialog.showModal === 'function') replaceDialog.showModal();
            else replaceDialog.setAttribute('open', '');
        };

        replaceBtn.addEventListener('click', () => {
            if (!replaceBtn.disabled && !replaceBtn.hidden) replaceFileInput.click();
        });
        replaceFileInput.addEventListener('change', async () => {
            const files = [...(replaceFileInput.files ?? [])];
            replaceFileInput.value = '';
            if (!files.length) return;

            let parsed: ValidatedBackupEnvelope[];
            try {
                parsed = await Promise.all(files.map(async file =>
                    parseBackupJson(await file.text()),
                ));
            } catch (e) {
                status.textContent = e instanceof BackupValidationError
                    ? t('ov.backupBadFile')
                    : t('ov.backupImportError', { msg: e instanceof Error ? e.message : String(e) });
                return;
            }

            if (parsed.length === 1 && (parsed[0].kind === 'restore' || parsed[0].kind === 'replays')) {
                status.textContent = t('ov.backupReplaceNeedFull');
                return;
            }

            let env: ValidatedBackupEnvelope;
            try {
                env = combineBackupEnvelopes(parsed);
            } catch (e) {
                status.textContent = e instanceof BackupValidationError
                    ? t('ov.backupBadFile')
                    : t('ov.backupImportError', { msg: e instanceof Error ? e.message : String(e) });
                return;
            }
            if (isEmptyBackup(env.tables, env.questFlow)) {
                status.textContent = t('ov.backupBadFile');
                return;
            }

            let localEnv;
            try {
                localEnv = await buildFullEnvelope(db);
            } catch (e) {
                status.textContent = t('ov.backupImportError', { msg: String(e) });
                return;
            }
            const localSummary = summarizeBackupTables(localEnv.tables);
            const incomingSummary = summarizeBackupTables(env.tables);
            const older = localSummary.latestRecordTs !== null
                && (incomingSummary.latestRecordTs === null || incomingSummary.latestRecordTs < localSummary.latestRecordTs);
            const fewer = incomingSummary.totalRecords < localSummary.totalRecords;
            const hasLocalExportable = !isEmptyBackup(localEnv.tables, localEnv.questFlow);

            el.querySelector('#bk-rep-local-stats')!.textContent = formatStats(localSummary);
            el.querySelector('#bk-rep-local-latest')!.textContent = t('ov.backupReplaceLatest', {
                date: localSummary.latestRecordTs ? fmtTs(localSummary.latestRecordTs) : '—',
            });
            el.querySelector('#bk-rep-inc-stats')!.textContent = formatStats(incomingSummary);
            el.querySelector('#bk-rep-inc-latest')!.textContent = t('ov.backupReplaceLatest', {
                date: incomingSummary.latestRecordTs ? fmtTs(incomingSummary.latestRecordTs) : '—',
            });
            el.querySelector('#bk-rep-inc-exported')!.textContent = t('ov.backupReplaceExportedAt', {
                date: env.exportedAt ? fmtTs(env.exportedAt) : '—',
            });
            replaceWarnEl.hidden = !(older || fewer);
            replaceSafetyWrap.hidden = !hasLocalExportable;
            replaceSafetyCheck.checked = hasLocalExportable;
            pendingReplaceEnv = env;
            openReplaceDialog();
        });

        el.querySelector('#backup-replace-cancel')!.addEventListener('click', () => {
            pendingReplaceEnv = undefined;
            closeReplaceDialog();
        });
        replaceDialog.addEventListener('cancel', () => {
            pendingReplaceEnv = undefined;
        });

        replaceConfirmBtn.addEventListener('click', async () => {
            const env = pendingReplaceEnv;
            pendingReplaceEnv = undefined;
            closeReplaceDialog();
            if (!env || importing) return;

            importing = true;
            importBtn.disabled = true;
            replaceBtn.disabled = true;
            status.textContent = t('ov.backupReplacing');

            let safetyFile: string | undefined;
            try {
                if (replaceSafetyCheck.checked) {
                    try {
                        const latestLocal = await buildFullEnvelope(db);
                        if (!isEmptyBackup(latestLocal.tables, latestLocal.questFlow)) {
                            const name = safetyBackupFileName(latestLocal.exportedAt);
                            downloadText(name, JSON.stringify(latestLocal), 'application/json');
                            safetyFile = name;
                        }
                    } catch (e) {
                        status.textContent = t('ov.backupReplaceSafetyFailed', { msg: String(e) });
                        return;
                    }
                }

                await replaceBackup(db, env);
            } catch (e) {
                status.textContent = e instanceof BackupValidationError
                    ? t('ov.backupBadFile')
                    : t('ov.backupImportError', { msg: String(e) });
                return;
            } finally {
                importing = false;
                void refreshImportState();
            }

            const total = countBackupRecords(env.tables);
            let reloaded = true;
            try {
                await ctx.reloadState();
            } catch (e) {
                reloaded = false;
                console.error('[overview] 覆蓋還原後重載遊戲狀態失敗', e);
            }
            void refreshRetention();
            status.textContent = !reloaded
                ? t('ov.backupReplacedReloadFailed', { n: total })
                : safetyFile
                    ? t('ov.backupReplacedWithSafety', { n: total, safetyFile })
                    : t('ov.backupReplaced', { n: total });
        });

        // ── 重播層裁剪（保留規則）──
        const cfg = loadRetentionCfg();
        const retStat = el.querySelector<HTMLElement>('#backup-retention-stat')!;
        const retStatus = el.querySelector<HTMLElement>('#backup-retention-status')!;
        const cfgBag = cfg as unknown as Record<string, boolean | number>;
        el.querySelectorAll<HTMLInputElement>('#backup-retention [data-rc]').forEach(inp => {
            const k = inp.dataset.rc!;
            if (inp.type === 'checkbox') inp.checked = cfgBag[k] as boolean;
            else inp.value = String(cfgBag[k]);
            inp.addEventListener('change', () => {
                cfgBag[k] = inp.type === 'checkbox' ? inp.checked : Math.max(0, Number(inp.value) || 0);
                try {
                    saveRetentionCfg(cfg);
                } catch (e) {
                    retStatus.textContent = t('ov.backupWriteError', { msg: String(e) });
                }
                scheduleRefresh();
            });
        });

        const pruneBtn = el.querySelector<HTMLButtonElement>('#backup-prune')!;
        // 統計列快取：驅動「可裁剪場數」顯示與按鈕狀態，並作為確認當下的候選集合；刪除路徑一律重讀。
        let cachedPrunableKeys = new Set<number>();
        let pruning = false;
        let debouncing = false;
        let statsRun: Promise<void> | undefined;
        let statsAgain = false;
        let refreshTimer: ReturnType<typeof setTimeout> | undefined;
        // 統計排程中或查詢進行中，候選集合不可信，不允許裁剪。
        const syncPruneBtn = () => {
            pruneBtn.disabled = debouncing || !!statsRun || pruning || cachedPrunableKeys.size === 0;
        };
        const baseOf = (masterId: number | undefined) => ctx.state.baseShipId(masterId);
        const readRetentionTables = () => Promise.all([
            db.replays.toArray(), db.sorties.toArray(), db.shipObtained.toArray(),
        ]);
        // 同時只跑一個讀取；進行中又被要求時只補跑一輪，不另開三張整表的重複查詢。
        const refreshRetention = (): Promise<void> => {
            if (statsRun) { statsAgain = true; return statsRun; }
            statsRun = (async () => {
                try {
                    do {
                        statsAgain = false;
                        try {
                            const [replays, sorties, shipObtained] = await readRetentionTables();
                            if (ctx.signal?.aborted) return;
                            const keys = computePrunableKeys(
                                replays, sorties, shipObtained, baseOf, unclearedMapsOf(ctx.state), cfg, Date.now(),
                            );
                            cachedPrunableKeys = new Set(keys);
                            const prunables = replays.filter(r => cachedPrunableKeys.has(r.sortieKey));
                            const bytes = prunables.reduce((n, r) => n + JSON.stringify(r).length, 0);
                            retStat.textContent = t('ov.retStat', {
                                total: replays.length, keep: replays.length - prunables.length,
                                prune: prunables.length, size: (bytes / 1048576).toFixed(2),
                            });
                        } catch (e) {
                            cachedPrunableKeys = new Set();
                            retStat.textContent = t('ov.retStatError', { msg: String(e) });
                        }
                    } while (statsAgain);
                } finally {
                    statsRun = undefined;
                    syncPruneBtn();
                }
            })();
            syncPruneBtn();
            return statsRun;
        };
        // 連續變更選項與連續的戰鬥封包只合併成一次統計。
        const scheduleRefresh = () => {
            debouncing = true;
            syncPruneBtn();
            clearTimeout(refreshTimer);
            refreshTimer = setTimeout(() => { debouncing = false; void refreshRetention(); }, RETENTION_DEBOUNCE_MS);
        };
        ctx.signal?.addEventListener('abort', () => clearTimeout(refreshTimer));
        // 其他分頁（或遊戲）新增封包後立即鎖定匯入；重播結算或海域進度時再刷新裁剪統計。
        ctx.onStateChange?.(paths => {
            if (!el.isConnected) return;
            void refreshImportState();
            if (paths.some(path => path.endsWith('battleresult') || path === 'api_get_member/mapinfo')) scheduleRefresh();
        });
        void refreshRetention();

        pruneBtn.addEventListener('click', async () => {
            if (pruneBtn.disabled) return;
            // 記下使用者看到並確認的候選主鍵；刪除前重讀後只能是它的子集。
            const confirmed = new Set(cachedPrunableKeys);
            if (!confirm(t('ov.retPruneConfirm', { n: confirmed.size }))) return;
            // 裁剪期間停用按鈕：連點會對同一批重播重複讀取、重算並刪除。
            pruning = true;
            syncPruneBtn();
            try {
                // confirm 之後、bulkDelete 之前：讀最新資料重算，絕不用過期快取。
                const [replays, sorties, shipObtained] = await readRetentionTables();
                const freshKeys = computePrunableKeys(
                    replays, sorties, shipObtained, baseOf, unclearedMapsOf(ctx.state), cfg, Date.now(),
                );
                if (!freshKeys.length) {
                    retStatus.textContent = t('ov.retPruneCancelled');
                    return;
                }
                // 出現未確認的主鍵（即使總數相同）就中止，finally 會更新統計讓使用者重新確認。
                if (freshKeys.some(key => !confirmed.has(key))) {
                    retStatus.textContent = t('ov.retPruneChanged');
                    return;
                }
                await db.replays.bulkDelete(freshKeys);
                retStatus.textContent = t('ov.retPruned', { n: freshKeys.length });
            } catch (e) {
                retStatus.textContent = t('ov.backupWriteError', { msg: String(e) });
            } finally {
                pruning = false;
                await refreshRetention();
            }
        });
    },
};
