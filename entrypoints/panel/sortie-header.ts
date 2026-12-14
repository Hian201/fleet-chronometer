// 出擊面板標頭：海域代號、關卡量表與節點軌跡的 HTML，以及節點字母與節點樣式。
// 資料只讀 GameState，不碰 DOM。
import { esc } from '@/utils/html-escape';
import { getLang, t } from '@/utils/ui-i18n';
import type { GameState, SortieInfoView } from '@/utils/state';
import { isBossNode } from '@/utils/boss-node';
import { nodeLabel } from '@/utils/map-node-letters';
import { diffLabel, isEventWorld, mapLabel } from '@/utils/sortie-detail';
import { NODE_KIND_KEYS, nodeKindKey } from '@/utils/map-node-kind';
import { isDefeatCountTpGauge, isGaugeZeroed } from '@/utils/gauge-clear';
import { bossNodeSvg } from './sortie-glyphs';
import { sortieGaugeBarHtml } from './sortie-gauge';

export function getEdgeLetter(mapArea: number, mapNo: number, edgeId: number) {
    // 節點字母不在任何封包裡，只能透過 utils/map-node-letters.ts 查對照表。
    // 封包 edge 編號沒有可驗證的字母推導規則，故查不到對照時顯示遊戲的 cell 編號，不推算。
    return nodeLabel(`${mapArea}-${mapNo}`, edgeId);
}

// 節點顏色只使用已有封包語意：能動分歧明確為白色，其餘已驗證的非戰鬥節點為藍色。
// 沒有 event_id／event_kind 的舊紀錄不補猜，維持原本的戰鬥節點樣式。
export const NON_BATTLE_NODE_KINDS = new Set<string>([
    NODE_KIND_KEYS.resource,
    NODE_KIND_KEYS.maelstrom,
    NODE_KIND_KEYS.noEnemy,
    NODE_KIND_KEYS.nothing,
    NODE_KIND_KEYS.airRecon,
    NODE_KIND_KEYS.escortSuccess,
    NODE_KIND_KEYS.landing,
]);
function sortieNodeClass(node: { eventId?: number; eventKind?: number }, current: boolean) {
    const kind = nodeKindKey(node.eventId, node.eventKind);
    const classes = ['s-node', 'visited'];
    if (kind === NODE_KIND_KEYS.branch) classes.push('branch');
    else if (kind && NON_BATTLE_NODE_KINDS.has(kind)) classes.push('no-battle');
    if (current) classes.push('current');
    return classes.join(' ');
}
// 出擊標頭：海域代號＋量表＋節點軌跡。
export function sortieHeaderHtml(state: GameState, sortie: SortieInfoView): string {
    // 標題列：海域編號 + 節點軌跡 + 狀態，合併為一行省高度。
    // 關卡進度使用 mapinfo 的兩種量表（見 state.ts MapGaugeView 註解）。
    // 無資料（尚未開過海域選擇畫面）時不顯示，難度亦然。
    const gauge = state.currentMapGauge();
    // 海域代號：活動海域用遊戲介面與玩家的說法 E{n}＋難度徽章（甲乙丙丁），內部編號
    // （62-1）只留在 tooltip；一般海域維持 6-5 這種寫法。**與出擊紀錄分區共用
    // sortie-detail.ts 的 mapLabel/diffLabel**，兩邊寫法不會各自漂移。
    // 難度取自 mapinfo 的 api_selected_rank，一般圖／尚未選難度恆為 0＝不顯示徽章。
    const mapCode = `${sortie.mapArea}-${sortie.mapNo}`;
    const isEvent = isEventWorld(sortie.mapArea);
    const mapStr = mapLabel({ event: isEvent, mapnum: sortie.mapNo, map: mapCode });
    const diff = isEvent ? diffLabel(gauge?.selectedRank ?? 0) : '';
    let nodeDots = '';
    for (const [index, n] of sortie.nodes.entries()) {
        const letter = getEdgeLetter(sortie.mapArea, sortie.mapNo, n.id);
        const isBoss = isBossNode(n);
        const nodeClass = sortieNodeClass(n, index === sortie.nodes.length - 1);
        // 節點種類不只靠顏色辨識：一般戰鬥只寫字母，其餘附上種類（重用 node.* 文案）。
        const kindKey = isBoss ? 'node.boss' : nodeKindKey(n.eventId, n.eventKind);
        const nodeTitle = esc(kindKey ? `${letter}${getLang() === 'en' ? ': ' : '：'}${t(kindKey)}` : String(letter));
        nodeDots += isBoss
            ? `<div class="${nodeClass} boss" title="${nodeTitle}">${bossNodeSvg(letter)}</div>`
            : `<div class="${nodeClass}" title="${nodeTitle}">${esc(letter)}</div>`;
    }
    let gaugeHtml = '';
    // 量表本體：一顆圓矩 pill，殘量條當背景、**剩餘實數直接寫在條子裡**。
    // 使用者要求（活動海域）一眼看到 2760/4600 這種攻略血量，而不是由 HP 推估的
    // 「剩 N 次」——推估值不是封包事實，改留在 tooltip 裡當補充說明。
    const gaugeBar = (now: number, max: number, zansatsu: boolean, title: string, estimated = false, transport = false) => sortieGaugeBarHtml({
        now, max, finalPhase: zansatsu, title, estimated, transport,
    });
    const estimated = gauge?.source === 'estimate';
    const estLine = estimated ? t('sortie.gaugeEstimatedHint') : '';
    if (isGaugeZeroed(gauge)) {
        // 已攻略或本段量表已歸零時顯示 ✓（不猜下一段）。
        const clearLabel = gauge?.cleared ? t('sortie.cleared') : t('sortie.gaugeCleared');
        gaugeHtml = `<div class="s-gauge cleared" title="${esc(clearLabel)}">✓</div>`;
    } else if (gauge?.gaugeType === 1 && gauge.requiredDefeatCount > 0) {
        // 擊破數式（一般圖5番/EO）：量表隨擊破遞減，條子裡寫「剩餘擊破次數／需求次數」
        // （與 gaugeType 2 一致採剩餘語意，避免把已擊破數誤讀為剩餘數）
        const remain = Math.max(0, gauge.requiredDefeatCount - gauge.defeatCount);
        const title = [
            t('sortie.remainingHits', { n: remain, done: gauge.defeatCount, total: gauge.requiredDefeatCount }),
            estLine,
        ].filter(Boolean).join('\n');
        // 擊破數式沒有可驗證的 boss HP 斬殺線，剩最後一次也不能冒充「Final」。
        gaugeHtml = gaugeBar(
            remain,
            gauge.requiredDefeatCount,
            false,
            title,
            estimated,
        );
    } else if (gauge && isDefeatCountTpGauge(gauge)) {
        // 一般海域 TP（如 5-6 第一段）：mapinfo 以已登陸量／上限表示，條子寫剩餘 TP。
        const remain = Math.max(0, gauge.requiredDefeatCount - gauge.defeatCount);
        const title = [
            t('sortie.tpGaugeTitle', { now: remain, max: gauge.requiredDefeatCount }),
            estLine,
        ].filter(Boolean).join('\n');
        gaugeHtml = gaugeBar(remain, gauge.requiredDefeatCount, false, title, estimated, true);
    } else if ((gauge?.gaugeType === 2 || gauge?.gaugeType === 3) && gauge.maxHp > 0 && gauge.maxHp !== 9999) {
        // HP量表式(gaugeType 2, boss撃破)／TP輸送型(gaugeType 3)：條子裡一律寫封包實數
        // 「剩餘/最大」。剩餘次數是由 boss 旗艦 HP 推估的衍生值，改放 tooltip。
        const isTpGauge = gauge.gaugeType === 3;
        const r = isTpGauge ? null : state.mapRemainingRuns();
        const hint = r != null
            ? t('sortie.hintEstRuns', { n: r, kind: t('sortie.kindDefeat') })
            : isTpGauge ? '' : t('sortie.hintNeedBoss');
        // boss 撃破型殘量小於或等於最終形態 Boss HP → 進入斬殺期；TP 輸送型不適用。
        // 不用 `r === 1`：這裡直接沿用 mapInFinalPhase 的血條／Boss 證據判定。
        const zansatsu = !isTpGauge && state.mapInFinalPhase();
        const title = [
            isTpGauge
                ? t('sortie.tpGaugeTitle', { now: gauge.nowHp, max: gauge.maxHp })
                : t('sortie.gaugeTitle', { now: gauge.nowHp, max: gauge.maxHp, hint }),
            zansatsu ? t('sortie.zansatsuLabel') : '',
            estLine,
        ].filter(Boolean).join('\n');
        gaugeHtml = gaugeBar(gauge.nowHp, gauge.maxHp, zansatsu, title, estimated, isTpGauge);
    } else if (gauge?.gaugeType === 2 && gauge.maxHp === 9999) {
        // maxHp=9999：尚未選擇難度的佔位值，非真實 100%。
        gaugeHtml = `<div class="s-gauge locked" title="${esc(t('sortie.notChosenDifficulty'))}">🔒</div>`;
    } else if (gauge) {
        gaugeHtml = `<div class="s-gauge uncleared" title="${esc(t('sortie.uncleared'))}">－</div>`;
    }
    return `
        <div class="s-header">
            <div class="s-map-id" title="${esc(diff ? `${mapCode}・${diff}` : mapCode)}">${esc(mapStr)}${diff ? `<i>${esc(diff)}</i>` : ''}</div>
            ${gaugeHtml}
            <div class="s-nodes">${nodeDots}</div>
        </div>
    `;
}
