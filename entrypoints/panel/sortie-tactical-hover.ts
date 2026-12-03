// 出擊面板戰術浮層（陸航抵達／支援艦隊／友軍艦隊）的共用純字串渲染函式。
// 正式 panel（entrypoints/panel/main.ts）與離線預覽（tools/preview/panel-sortie.ts）共用同一套輸出。
import { esc } from '@/utils/html-escape';
import { t } from '@/utils/ui-i18n';
import type { BattleFriendlyView, BattleLbasView, BattleSupportAirView, BattleSupportView } from '@/utils/battle-types';

export interface TacticalEnemyDisplay {
    name: string;
    damage: number;
    crit: boolean;
    sunk: boolean;
}

export interface TacticalFriendlyShipDisplay {
    name: string;
    damage: number;
    crit: boolean;
}

export interface TacticalSupportWaveDisplay {
    phase: 'day' | 'night';
    kind: BattleSupportView['kind'];
    deckId: number;
    damage: number;
    shipNames: readonly string[];
    air?: BattleSupportAirView;
    enemies: { main: readonly TacticalEnemyDisplay[]; escort: readonly TacticalEnemyDisplay[] };
}

const SEIKU_KEYS = ['seiku.even', 'seiku.secured', 'seiku.superior', 'seiku.inferior', 'seiku.lost'] as const;

const SUPPORT_KIND_KEYS: Record<BattleSupportView['kind'], string> = {
    air: 'sortie.supportKindAir',
    asw: 'sortie.supportKindAsw',
    torpedo: 'sortie.supportKindTorpedo',
    shelling: 'sortie.supportKindShelling',
};

// damage 為 null 時（友軍只觀測到名單、尚無戰鬥明細）卡頭不列總傷，避免把「未知」寫成 0。
function cardHeaderHtml(
    title: string,
    damage: number | null,
    opts: { badge?: string; badgeAccent?: boolean; lost?: number } = {},
): string {
    const badgeHtml = opts.badge
        ? `<span class="s-tac-pill${opts.badgeAccent ? ' accent' : ''}">${esc(opts.badge)}</span>`
        : '';
    const damageHtml = damage === null
        ? ''
        : `<span class="s-tac-kpi"><span class="s-tac-kpi-l">${esc(t('sortie.tacTotalDamage'))}</span><b class="${damage > 0 ? 'dmg' : 'zero'}">${damage}</b></span>`;
    const lostHtml = opts.lost && opts.lost > 0
        ? `<span class="s-tac-kpi"><span class="s-tac-kpi-l">${esc(t('sortie.tacPlanesLost'))}</span><i class="loss">−${opts.lost}</i></span>`
        : '';
    const closeLabel = esc(t('sortie.tacCloseAria'));
    return `<div class="s-tac-head">
        <span class="s-tac-head-l"><span class="s-tac-title">${esc(title)}</span>${badgeHtml}</span>
        <span class="s-tac-kpis">
          ${damageHtml}
          ${lostHtml}
          <button type="button" class="s-tac-close" data-tac-close aria-label="${closeLabel}" title="${closeLabel}">×</button>
        </span>
      </div>`;
}

function enemyDamageText(damage: number, crit: boolean): { cls: string; text: string } {
    if (damage <= 0) return { cls: 'zero', text: '0' };
    if (crit) return { cls: 'crit', text: `−${damage}★` };
    return { cls: 'hit', text: `−${damage}` };
}

function enemyColumnHtml(items: readonly TacticalEnemyDisplay[], header?: string): string {
    const headHtml = header ? `<span class="s-tac-col-h">${esc(header)}</span>` : '';
    const rows = items.map((item, idx) => {
        const { cls, text } = enemyDamageText(item.damage, item.crit);
        return `<span class="s-tac-row${item.sunk ? ' sunk' : ''}">
            <span class="s-tac-pos">${idx + 1}</span>
            <span class="s-tac-name" title="${esc(item.name)}">${esc(item.name)}</span>
            <span class="s-tac-val ${cls}">${text}</span>
          </span>`;
    }).join('');
    return `<span class="s-tac-col">${headHtml}${rows}</span>`;
}

function enemyGridHtml(
    enemies: { main: readonly TacticalEnemyDisplay[]; escort: readonly TacticalEnemyDisplay[] },
): string {
    const hasMain = enemies.main.length > 0;
    const hasEscort = enemies.escort.length > 0;
    if (!hasMain && !hasEscort) return '';
    if (hasEscort) {
        // 敵聯合艦隊與出擊面板敵艦區同序：左隨伴、右主隊，方便眼神直接對照。
        return `<div class="s-tac-grid two-col">
            ${enemyColumnHtml(enemies.escort, t('sortie.escortFleet'))}
            ${enemyColumnHtml(enemies.main, t('sortie.mainFleet'))}
          </div>`;
    }
    return `<div class="s-tac-grid one-col">${enemyColumnHtml(enemies.main)}</div>`;
}

function lbasWavesHtml(waves: BattleLbasView['waves']): string {
    const head = `<span class="s-lbas-wave head">
        <span class="wave">${esc(t('sortie.lbasColWave'))}</span>
        <span>${esc(t('sortie.lbasColBase'))}</span>
        <span class="num">${esc(t('sortie.lbasColSent'))}</span>
        <span class="air">${esc(t('sortie.lbasColSeiku'))}</span>
        <span class="num">${esc(t('sortie.lbasColShotDown'))}</span>
        <span class="num">${esc(t('sortie.lbasColDamage'))}</span>
        <span class="num">${esc(t('sortie.lbasColLost'))}</span>
      </span>`;
    let regularWaveNo = 0;
    const rows = waves.map(w => {
        const waveLabel = w.jet ? '—' : String(++regularWaveNo);
        const jetLabel = t('sortie.lbasBaseJet');
        const baseLabel = w.jet
            ? (w.baseId > 0 ? `${jetLabel}#${w.baseId}` : jetLabel)
            : (w.baseId > 0 ? `#${w.baseId}` : '—');
        const baseCls = w.jet || w.baseId > 0 ? 'base' : 'base zero';
        const seikuKey = w.seiku !== null ? SEIKU_KEYS[w.seiku] : undefined;
        const seikuLabel = seikuKey ? t(seikuKey) : '—';
        const seikuCls = w.seiku !== null ? ` sk-${w.seiku}` : ' zero';
        const shotDown = w.enemyPlanes > 0 || w.enemyLost > 0
            ? `<span class="num"><span class="sd-hit">${w.enemyLost}</span><span class="sd-tot">/${w.enemyPlanes}</span></span>`
            : '<span class="num zero">—</span>';
        const dmg = w.damage > 0
            ? `<span class="num"><b>${w.damage}</b></span>`
            : '<span class="num zero">0</span>';
        const lost = w.lost > 0
            ? `<span class="num lost"><i>−${w.lost}</i></span>`
            : '<span class="num zero">0</span>';
        return `<span class="s-lbas-wave${w.jet ? ' jet' : ''}">
            <span class="wave">${esc(waveLabel)}</span>
            <span class="${baseCls}">${esc(baseLabel)}</span>
            <span class="num">${w.sent}</span>
            <span class="air${seikuCls}">${esc(seikuLabel)}</span>
            ${shotDown}
            ${dmg}
            ${lost}
          </span>`;
    }).join('');
    return `<div class="s-lbas-waves">${head}${rows}</div>`;
}

export function sortieLbasHoverHtml(
    lbas: BattleLbasView,
    enemies: { main: readonly TacticalEnemyDisplay[]; escort: readonly TacticalEnemyDisplay[] },
): string {
    const head = cardHeaderHtml(t('sortie.tacHeadLbas'), lbas.damage, { lost: lbas.lost });
    const waves = lbasWavesHtml(lbas.waves);
    const targets = enemyGridHtml(enemies);
    // 預設 tabindex="-1"：避開 Chromium KeyboardFocusableScrollers 把純滑入預覽的可捲動區塊
    // 納入 Tab 順序；正式展開（.tac-open）時由面板改為 tabindex="0" 供鍵盤捲動。
    return `${head}<div class="s-tac-body" tabindex="-1">${waves}${targets}</div>`;
}

function supportAirMetaHtml(air: BattleSupportAirView | undefined, includeLost: boolean): string {
    if (!air) return '';
    const parts = [esc(t('sortie.tacPlanesSent', { n: air.sent }))];
    if (air.enemyPlanes > 0 || air.enemyLost > 0) {
        parts.push(esc(t('sortie.tacPlanesDown', { lost: air.enemyLost, total: air.enemyPlanes })));
    }
    if (includeLost && air.lost > 0) {
        parts.push(`${esc(t('sortie.tacPlanesLost'))} <i class="loss">−${air.lost}</i>`);
    }
    return `<div class="s-tac-meta">${parts.join('<span class="s-tac-dot">·</span>')}</div>`;
}

function supportRosterHtml(shipNames: readonly string[]): string {
    if (!shipNames.length) return '';
    return `<div class="s-tac-roster">${shipNames.map(name => `<span class="s-tac-chip" title="${esc(name)}">${esc(name)}</span>`).join('')}</div>`;
}

/**
 * 支援按鈕的無障礙名稱。單批支援沿用「種類（第 N 艦隊）傷害＋編成」；
 * 同節點含多批支援時只念總傷，避免把跨批總傷誤歸給第一支艦隊（各批明細在展開卡內）。
 */
export function sortieSupportAriaLabel(support: BattleSupportView, shipNames: readonly string[]): string {
    if (support.waves && support.waves.length > 1) {
        return t('sortie.supportMultiAria', { damage: support.damage });
    }
    return [
        t('sortie.supportDamage', {
            kind: t(SUPPORT_KIND_KEYS[support.kind]),
            deck: support.deckId || '?',
            damage: support.damage,
        }),
        shipNames.length ? t('sortie.supportShips', { ships: shipNames.join('／') }) : '',
    ].filter(Boolean).join('\n');
}

export function sortieSupportHoverHtml(
    support: BattleSupportView,
    shipNames: readonly string[],
    enemies: { main: readonly TacticalEnemyDisplay[]; escort: readonly TacticalEnemyDisplay[] },
    waves?: readonly TacticalSupportWaveDisplay[],
): string {
    // 同節點有複數支援批次（例如日間第 3 艦隊＋夜間第 4 艦隊）時，逐批列出各自的艦隊與戰果，
    // 避免把不同支援艦隊的傷害或擊沉混算在第一支艦隊名下。
    if (waves && waves.length > 1) {
        const totalLost = waves.reduce((sum, w) => sum + (w.air?.lost ?? 0), 0);
        const head = cardHeaderHtml(t('sortie.supportFleetTitle'), support.damage, { lost: totalLost });
        const sections = waves.map(w => {
            const phaseLabel = t(w.phase === 'night' ? 'sortie.tacSupportNight' : 'sortie.tacSupportDay');
            const kindLabel = t(SUPPORT_KIND_KEYS[w.kind]);
            const deckBadge = w.deckId > 0 ? `<span class="s-tac-pill">${esc(t('sortie.tacDeckBadge', { n: w.deckId }))}</span>` : '';
            const dmgCls = w.damage > 0 ? 'dmg' : 'zero';
            return `<div class="s-tac-wave-sec">
                <div class="s-tac-subhead">
                  <span class="s-tac-head-l"><span class="s-tac-subtitle">${esc(`${phaseLabel}・${kindLabel}`)}</span>${deckBadge}</span>
                  <span class="s-tac-kpi"><span class="s-tac-kpi-l">${esc(t('sortie.tacTotalDamage'))}</span><b class="${dmgCls}">${w.damage}</b></span>
                </div>
                ${supportAirMetaHtml(w.air, true)}
                ${supportRosterHtml(w.shipNames)}
                ${enemyGridHtml(w.enemies)}
              </div>`;
        }).join('');
        return `${head}<div class="s-tac-body multi" tabindex="-1">${sections}</div>`;
    }
    const single = waves?.[0];
    const kind = single?.kind ?? support.kind;
    const deckId = single?.deckId ?? support.deckId;
    const damage = single?.damage ?? support.damage;
    const air = single ? single.air : support.air;
    const names = single ? single.shipNames : shipNames;
    const targetEnemies = single ? single.enemies : enemies;
    const title = t(SUPPORT_KIND_KEYS[kind]);
    const badge = deckId > 0 ? t('sortie.tacDeckBadge', { n: deckId }) : undefined;
    const head = cardHeaderHtml(title, damage, { badge, lost: air?.lost });
    return `${head}<div class="s-tac-body" tabindex="-1">${supportAirMetaHtml(air, false)}${supportRosterHtml(names)}${enemyGridHtml(targetEnemies)}</div>`;
}

export function sortieFriendlyHoverHtml(
    friendly: BattleFriendlyView,
    ships: readonly TacticalFriendlyShipDisplay[],
    engagedEnemies: readonly TacticalEnemyDisplay[],
): string {
    const head = cardHeaderHtml(t('sortie.tacHeadFriendly'), friendly.damage, {
        badge: friendly.starShell ? t('ov.slBattleNightStarShell') : undefined,
        badgeAccent: true,
    });
    const shipRows = ships.length
        ? ships.map((s, idx) => {
            const cls = s.damage <= 0 ? 'zero' : s.crit ? 'crit' : 'hit';
            const text = s.damage <= 0 ? '0' : s.crit ? `${s.damage}★` : String(s.damage);
            return `<span class="s-tac-row">
                <span class="s-tac-pos">${idx + 1}</span>
                <span class="s-tac-name" title="${esc(s.name)}">${esc(s.name)}</span>
                <span class="s-tac-val ${cls}">${text}</span>
              </span>`;
        }).join('')
        : `<span class="s-tac-empty">${esc(t('sortie.tacFriendlyRosterUnknown'))}</span>`;
    const shipCol = `<span class="s-tac-col">
        <span class="s-tac-col-h">${esc(t('sortie.tacFriendlyRoster'))}</span>
        ${shipRows}
      </span>`;
    const unknownTargetNote = friendly.targetFleet === 'unknown'
        ? `<div class="s-tac-note">${esc(t('sortie.tacFriendlyTargetUnknown'))}</div>`
        : '';
    if (friendly.targetFleet === 'unknown' || !engagedEnemies.length) {
        return `${head}<div class="s-tac-body" tabindex="-1"><div class="s-tac-grid one-col">${shipCol}</div>${unknownTargetNote}</div>`;
    }
    const enemyLabel = t(friendly.targetFleet === 'escort' ? 'sortie.tacFriendlyEnemyEscort' : 'sortie.tacFriendlyEnemyMain');
    const enemyCol = enemyColumnHtml(engagedEnemies, enemyLabel);
    return `${head}<div class="s-tac-body" tabindex="-1"><div class="s-tac-grid two-col friendly">${shipCol}${enemyCol}</div></div>`;
}

// 只有 api_friendly_info 名單、尚無 api_friendly_battle 時的友軍卡：與完整戰果卡同一元件，
// 只列名單，卡頭不列傷害。
export function sortieFriendlyRosterHoverHtml(shipNames: readonly string[]): string {
    const rows = shipNames.map((name, idx) => `<span class="s-tac-row">
            <span class="s-tac-pos">${idx + 1}</span>
            <span class="s-tac-name" title="${esc(name)}">${esc(name)}</span>
          </span>`).join('');
    return `${cardHeaderHtml(t('sortie.tacHeadFriendly'), null)}<div class="s-tac-body" tabindex="-1"><div class="s-tac-grid one-col"><span class="s-tac-col">
        <span class="s-tac-col-h">${esc(t('sortie.tacFriendlyRoster'))}</span>
        ${rows}
      </span></div></div>`;
}
