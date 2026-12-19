// 面板編成列與調度配裝檢視共用的裝備 chip 渲染與有裝備判定。
// 純函式（依賴 html-escape 與 ui-i18n）；不得被 background／content script 匯入。
import { esc, gearIconHtml } from '@/utils/html-escape';
import type { GearView, OwnedShipView } from '@/utils/state';
import { t } from '@/utils/ui-i18n';
import { slotRestrictionOf } from '@/utils/slot-restrictions';

// 熟練度以符號表示（對映遊戲內熟練度徽章階層：1-3 直線、4-6 斜線、7 為 ace 雙箭）。
// 不吐數字（數字寬度隨值變動、破壞對齊），確切等級留在 chip 的 title 提示。'>' 需轉義。
const alvMark = (alv: number) =>
    ['', '|', '||', '|||', '/', '//', '///', '&gt;&gt;'][Math.min(7, Math.max(0, alv))];

export const alvU = (alv: number) => {
    const cls = alv >= 7 ? 'alv-ace' : alv >= 1 && alv <= 3 ? 'alv-lo' : '';
    return `<u${cls ? ` class="${cls}"` : ''}>${alvMark(alv)}</u>`;
};

// 改修：+1~+9 顯示數字，+10（滿改修）顯示五角星、不顯示數字；未改修回空字串。
export const impMark = (level: number) =>
    level >= 10 ? '★' : level > 0 ? String(level) : '';

// 空白 chip（未裝備槽位／跨艦補位槽共用）：子元素與有裝備的 chip 完全一致，寬高由
// 這些子元素自然撐出，不必硬編尺寸追平。ex=true（打洞格）先天裝不了有熟練度的裝備、
// 也裝不了飛機（無搭載數可言），故只留改修槽、不建 r-col 兩行結構，靠 .chip 既有的
// align-items:center 直接垂直置中。
// capacity：該槽是飛機槽時的滿載容量（即使真的沒裝備艦載機也要顯示，見 ShipView.slotCapacity
// 的說明）。非飛機槽是 undefined；但完全不可能搭載飛機的艦（驅逐艦等），部分實作
// 可能回傳 0 而非 undefined（該槽容量恰好 0＝不能放飛機），兩者都當「不顯示」處理
// （用 || 而非 ??），避免非空母艦種的空格白寫一個沒意義的「0」。
export const blankChip = (cls: string, ex = false, capacity?: number, slotNote = '') => {
    const title = slotNote ? ` title="${esc(slotNote)}"` : '';
    return ex ? `<span class="chip ${cls}"${title}><span class="g-icon-slot"></span><b></b></span>`
        : `<span class="chip ${cls}"${title}><span class="g-icon-slot"></span><span class="r-col"><span class="r-top"><u></u><b></b></span><em class="oc">${capacity || ''}</em></span></span>`;
};

// 單格裝備限制的 hover 說明（如補強改裝第 4 格禁裝主砲／魚雷等）；無限制回空字串。
export function slotRestrictionTitle(shipMst: number, slotIndex: number): string {
    const rule = slotRestrictionOf(shipMst, slotIndex);
    if (!rule) return '';
    const items = rule.tags.map(tag => t(`fleet.slotTag.${tag}`)).join(t('fleet.slotSep'));
    return t(rule.kind === 'deny' ? 'fleet.slotDeny' : 'fleet.slotAllowOnly', { items });
}

// 槽位附加的 hover 說明：空槽／非飛機裝備補上格納庫增設量（已裝飛機時已在 [now/max (+N)] 顯示，不重複），
// 再接上單格裝備限制；都沒有時回空字串。
export function slotExtraNote(shipMst: number, slotIndex: number, plus?: number, hasPlaneCount = false): string {
    const lines: string[] = [];
    if (!hasPlaneCount && plus && plus > 0) lines.push(t('fleet.hangarPlus', { n: plus }));
    const restriction = slotRestrictionTitle(shipMst, slotIndex);
    if (restriction) lines.push(restriction);
    return lines.join('\n');
}

// 搭載數的 hover 後綴。出擊途中的搭載數是**估算值**（遊戲只送整場合計損失機數，
// 不送逐格殘量，見 GameState.queuePlaneLoss／spreadPlaneLoss），必須標示，回港由母港封包實數校正。
export function slotCountTitle(g: GearView): string {
    if (g.count == null) return '';
    const plus = g.countMax != null && g.countPlus && g.countPlus > 0 ? ` (+${g.countPlus})` : '';
    const est = g.countEst ? `（${t('fleet.slotCountEst')}）` : '';
    return ` [${g.count}${g.countMax != null ? `/${g.countMax}${plus}` : ''}]${est}`;
}

// chip 結構：左側圖示、右欄（r-col）上排熟練＋改修、下排搭載機數——下排所有 chip
// （含空格、非飛機槽）都保留高度且靠左，確保每艘艦列高一致、對齊點固定。艦載機槽
// （g.count 有值）才有數字：滿載低調灰、戰損（少於滿載）轉橘、全滅轉紅；滿載數
// 未知（缺 start2 maxeq）時只顯示數字不變色。調度配裝檢視的 GearView 不帶 count，下排一律留白。
export function gearChip(g: GearView, ex = false, slotNote = ''): string {
    const title = `${esc(g.name)}${g.level ? ` ★${g.level}` : ''}${g.alv ? ` »${g.alv}` : ''}${esc(slotCountTitle(g))}${slotNote ? `\n${esc(slotNote)}` : ''}`;
    if (ex) return `<span class="chip ${g.cat} ex" title="${title}">${gearIconHtml(g.icon, g.short)}<b>${impMark(g.level)}</b></span>`;
    const ocCls = g.count == null || g.countMax == null ? '' : g.count <= 0 ? 'zero' : g.count < g.countMax ? 'hit' : '';
    return `<span class="chip ${g.cat}" title="${title}">` +
        `${gearIconHtml(g.icon, g.short)}<span class="r-col"><span class="r-top">${alvU(g.alv)}<b>${impMark(g.level)}</b></span>` +
        `<em class="oc ${ocCls}">${g.count ?? ''}</em></span></span>`;
}

/** 該艦身上是否至少有一件裝備（含一般槽與補強增設）。 */
export function hasEquipment(s: Pick<OwnedShipView, 'gears' | 'exGear'>): boolean {
    return s.gears.some(Boolean) || s.exGear !== null;
}
