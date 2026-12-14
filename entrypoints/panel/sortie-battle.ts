// 出擊／演習面板戰鬥中的戰況區：大破警告、敵方編成、制空與航向、評級與陣形、機數損失、
// 夜戰裝備列、系統訊號列與結算掉落。只組 HTML 字串；DOM 更新與展開狀態保留由 main.ts 負責。
import { esc } from '@/utils/html-escape';
import { getLang, t } from '@/utils/ui-i18n';
import type { BattleEnemyShipView, GameState } from '@/utils/state';
import type { BattleInfoView } from '@/utils/battle-types';
import { nightRankTargets } from '@/utils/battle';
import { useItemDisplayName } from '@/utils/item-catalog';
import { practiceNightHtml } from './practice';
import { sortieDropSlotHtml } from './sortie-drop';
import { FORMATION_KEYS, formationSvgHtml, sakuraAnchorHtml } from './sortie-glyphs';
import { nightObservedOf, sortieNightHtml } from './sortie-night';
import { sortieFriendlyFleetHtml, sortieSystemRailHtml, type TacticalCardKind } from './sortie-system';

/** 回傳戰況區 HTML，以及清掉已無對應資料的戰術卡展開狀態之後的值。 */
export function sortieBattleHtml(
    state: GameState,
    info: BattleInfoView,
    isSortie: boolean,
    taihaDetailsHidden: boolean,
    openTacticalCard: TacticalCardKind | null,
): { html: string; openTacticalCard: TacticalCardKind | null } {
    // 損失機數：>0 時以紅色 -N 顯示（例：-23）
    const planeLost = (lost: number) => lost > 0 ? `<i>−${lost}</i>` : '';
    // 敵我方機數格一律保留本場的紅色損失數。結算後仍需能回看這一戰的代價，不能只剩
    // 殘存數而失去戰損資訊；數值維持「出擊機數 − 損失」的同一語意。
    const planeCell = (v: { count: number; lost: number }) => `<b>${v.count}</b>${planeLost(v.lost)}`;
    let html = '';
    // ── 大破警告 ──
    // 警告絕對定位於航空戰欄，不參與一般流，避免推動固定高度的敵艦列與系統列。
    // 旗艦大破後不能前往下一節點；因此不得同時顯示司令部退避的選項。
    // 旗艦大破與一般大破共用同一顆切換按鈕：點擊只隱藏文字、保留紅框，露出底下的機數。
    let taihaWarning: { kind: 'flagship' | 'generic'; head: string; hint: string; title: string } | null = null;
    if (!isSortie) {
        // 演習不會轟沈、也沒有進擊或退避，不顯示大破警告。
    } else if (info.flagshipTaiha) {
        const dameconMst = info.flagshipDamecon === 1 ? 42 : info.flagshipDamecon === 2 ? 43 : 0;
        const head = dameconMst
            ? t('sortie.taihaFlagshipDamecon', { item: state.gearName(dameconMst) })
            : t('sortie.taihaFlagship');
        taihaWarning = {
            kind: 'flagship',
            head,
            hint: '',
            title: dameconMst ? t('sortie.taihaFlagshipDameconTitle', { item: state.gearName(dameconMst) }) : head,
        };
    } else if (info.isTaiha) {
        const retreat = state.retreatAvailability();
        const canRetreat = retreat.state === 'ready';
        const retreatText = t(canRetreat ? 'sortie.taihaRetreatHint' : 'sortie.taihaRetreatNoEscort');
        const retreatTitle = canRetreat
            ? retreat.kind === 'combined' ? t('sortie.taihaRetreatHintTitle') : t('sortie.taihaRetreatSoloTitle')
            : t('sortie.taihaRetreatNoEscortTitle');
        taihaWarning = {
            kind: 'generic',
            head: t('sortie.taihaWarning'),
            hint: retreatText,
            title: `${t('sortie.taihaWarning')}\n${retreatTitle}`,
        };
    }
    let taihaHtml = '';
    if (taihaWarning) {
        // 文字隱藏後按鈕沒有可見內容，無障礙名稱改由 aria-label 保留警告與切換方向。
        // 右上角折角是「可翻開」的視覺提示：展開態像紙角掀起、隱藏態留紅色角標。
        const toggleHint = t(taihaDetailsHidden ? 'sortie.taihaExpandHint' : 'sortie.taihaCollapseHint');
        const label = [taihaWarning.head, taihaWarning.hint].filter(Boolean).join(' ').replace(/\s+/g, ' ');
        taihaHtml = `<button type="button" class="taiha-alert s-taiha s-taiha-${taihaWarning.kind} s-taiha-toggle open${taihaDetailsHidden ? ' details-hidden' : ''}"
                id="taiha-toggle" aria-expanded="${!taihaDetailsHidden}"
                aria-label="${esc(`${label}：${toggleHint}`)}"
                title="${esc(`${taihaWarning.title}\n\n${toggleHint}`)}">
                <span class="taiha-head">${esc(taihaWarning.head)}</span>${taihaWarning.hint ? `
                <span class="taiha-hint">${esc(taihaWarning.hint)}</span>` : ''}
                <span class="taiha-flip" aria-hidden="true"></span>
              </button>`;
    }
    // 敵方編成：晶片式兩欄（隨伴在左、主隊在右，對齊遊戲排版）。
    // 單艦隊無隨伴時，僅顯示主隊單欄、橫向填滿（不留一半空白）。
    const eMain = info.resultFleets?.enemyMain || [];
    const eEsc = info.resultFleets?.enemyEscort || [];
    // 敵艦 hover 的詳細資訊：等級、素質四項與裝備清單。
    // 全部是戰鬥封包欄位（api_ship_lv／api_eParam／api_eSlot），封包沒帶就不寫那一行
    // ——空著比填 0 誠實（0 火力與「不知道火力」是兩件事）。
    // 逐項一行（素質四項、裝備逐顆），避免長名稱使 tooltip 任意折行而混淆數字與標籤。
    const enemyTitle = (name: string, hp: number, maxHp: number, d?: BattleEnemyShipView) => {
        const head = d?.lv ? `${name} Lv${d.lv}` : name;
        const lines = [head];
        if (maxHp > 0) lines.push(`HP ${Math.max(0, hp)}/${maxHp}`);
        if (d?.param) {
            lines.push(
                `${t('sortie.enemyFirepower')} ${d.param[0] ?? 0}`,
                `${t('sortie.enemyTorpedo')} ${d.param[1] ?? 0}`,
                `${t('sortie.enemyAa')} ${d.param[2] ?? 0}`,
                `${t('sortie.enemyArmor')} ${d.param[3] ?? 0}`,
            );
        }
        if (d?.slots.length) {
            lines.push(t('sortie.enemyGears'), ...d.slots.map((g: number) => `　${state.gearName(g)}`));
        }
        if (info.unattributedEnemyDamage) {
            lines.push(t('sortie.enemyHpUnconfirmedHint', { damage: info.unattributedEnemyDamage }));
        }
        return lines.join('\n');
    };
    const enemyChip = (s: typeof eMain[number], id: number, detail?: BattleEnemyShipView) => {
        const r = s.maxHp > 0 ? Math.max(0, s.hp) / s.maxHp : 0;
        const pct = Math.round(r * 100);
        const col = r <= 0 ? 'transparent' : r <= 0.25 ? 'var(--dmg-major)'
            : r <= 0.5 ? 'var(--dmg-mid)' : r <= 0.75 ? 'var(--dmg-minor)' : 'var(--hp-ok)';
        const name = id > 0 ? state.shipName(id) : '?';
        const sunk = s.hp <= 0;
        return `<div class="s-echip ${sunk ? 'sunk' : ''}" title="${esc(enemyTitle(name, s.hp, s.maxHp, detail))}">
                <span class="s-echip-name">${esc(name)}</span>
                <span class="s-echip-hp"><i style="width:${pct}%;background:${col}"></i></span>
            </div>`;
    };
    const colBody = (ships: typeof eMain, ids: number[], details: BattleEnemyShipView[]) =>
        `<div class="s-ecol-body">${ships.map((s, i) => enemyChip(s, ids[i] || 0, details[i])).join('')}</div>`;
    const singleCls = eEsc.length ? '' : ' single';
    // 敵艦晶片區（左）與索敵/戰爆（右）固定並排在同一個 181.5px 高的 row，
    // 不論敵艦數量都不移動位置：上緣接晶片頂＝不是跟「主隊/隨伴」文字對齊，
    // 下緣接晶片底＝我方/敵方戰爆的下緣對齊敵艦晶片區下緣。
    html += `<div class="s-battle-row">
            <div class="s-efleet-heads${singleCls}">
                ${eEsc.length ? `<div class="s-ecol-h">${t('sortie.escortFleet')}</div>` : ''}
                <div class="s-ecol-h">${t('sortie.mainFleet')}</div>
            </div>
            <div class="s-efleet-body${singleCls}${info.unattributedEnemyDamage ? ' hp-unconfirmed' : ''}">
                ${eEsc.length ? colBody(eEsc, info.enemyIdsEscort, info.enemyDetail.escort) : ''}
                ${colBody(eMain, info.enemyIds, info.enemyDetail.main)}
            </div>
            <div class="s-eside">`;
    const engKeys = ['eng.unknown', 'eng.parallel', 'eng.opposite', 'eng.tAdvantage', 'eng.tDisadvantage'];
    const seikuKeys = ['seiku.even', 'seiku.secured', 'seiku.superior', 'seiku.inferior', 'seiku.lost'];
    const eng = t(engKeys[info.formation[2]] || 'eng.unknown');
    const p = info.planes;
    // 制空狀態只在「真的有航空戰」時才有意義：雙方都沒出動艦載機時遊戲照樣送
    // api_stage1 且 api_disp_seiku=1（真封包實證：samples/61-4.json 的 f_count=0／
    // e_count=0／disp_seiku=1），直接照抄會在潛水艦點、水雷戰隊出擊等場合誤報
    // 「確保」。判準與出擊紀錄分區（overview/sections/sortie-log.ts）一致：兩軍
    // 艦戰機數合計為 0 就是沒有航空戰，顯示「無」而非猜一個制空狀態。
    const hasAirBattle = p.playerFighter.count + p.enemyFighter.count > 0;
    const seikuStr = hasAirBattle && seikuKeys[info.seiku] ? t(seikuKeys[info.seiku]) : t('sortie.none');
    // 制空與航向共用五階戰況權重色（--tac-*）：基準態（互角／同航戰）用一般字色，
    // 沒有航空戰或航向不明時用次要灰。索引依 api_disp_seiku 與 api_formation[2]。
    const seikuTier = hasAirBattle ? (['even', 'best', 'good', 'warn', 'bad'][info.seiku] ?? 'none') : 'none';
    const engTier = ['none', 'even', 'warn', 'best', 'bad'][info.formation[2]] ?? 'none';
    const enFormShort = t(FORMATION_KEYS[info.formation[1]] || 'form.unknown');
    const rankStr = info.rank && info.rank !== '?' ? info.rank : '?';
    const rankKey = rankStr.replace(/\?$/, '').toUpperCase();
    const rankNameKeys: Record<string, string> = {
        S: 'rank.s', A: 'rank.a', B: 'rank.b', C: 'rank.c', D: 'rank.d', E: 'rank.e',
    };
    const rankName = rankNameKeys[rankKey] ? t(rankNameKeys[rankKey]) : '';
    const rnkClass = rankStr !== '?' ? `rank-${rankStr.toLowerCase().replace(/[^a-z]/g, '')}` : 'rank-unknown';
    const rankPredCls = info.hasResult ? '' : ' predicted';
    const rankTitle = info.hasResult
        ? t('sortie.ratingConfirmed')
        : info.unattributedEnemyDamage
            ? t('sortie.ratingUnconfirmedTarget', { damage: info.unattributedEnemyDamage })
            : t('sortie.ratingPredicted');
    const rankHtml = `<div class="s-rank-result" title="${esc(rankTitle)}">
            <span class="s-rank-grade ${rnkClass}${rankPredCls}">${esc(rankKey || '?')}${rankKey && rankStr.endsWith('?') ? '<sup>?</sup>' : ''}</span>
            <span class="s-rank-name">${esc(rankName)}</span>
        </div>`;
    const formationHtml = `<div class="s-formation-compact" title="${esc(t('sortie.enemyFormationTitle'))}">
            <span class="s-formation-readout">${formationSvgHtml(info.formation[1])}<b>${esc(enFormShort)}</b></span>
        </div>`;
    const friendlyFleetHtml = sortieFriendlyFleetHtml(state, info, openTacticalCard);
    const nightHtml = sortieNightHtml(state, info, friendlyFleetHtml);
    const rail = sortieSystemRailHtml(state, info, openTacticalCard);
    openTacticalCard = rail.openTacticalCard;
    html += `
                <div class="s-priority-row">
                    <div class="s-priority-item t-${seikuTier}"><span>${t('sortie.airBattle')}</span><b>${esc(seikuStr)}</b></div>
                    <div class="s-priority-item t-${engTier}"><span>${t('sortie.heading')}</span><b>${esc(eng)}</b></div>
                </div>
                <div class="s-rank-row">${rankHtml}${formationHtml}</div>
                <div class="s-air-wrap${taihaHtml && !taihaDetailsHidden ? ' covered' : ''}">
                    <div class="s-air-loss-grid" aria-label="${esc(t('sortie.airLossGridAria'))}">
                        <div class="s-air-loss-head"><b>${t('sortie.ourSide')}</b><span aria-hidden="true"></span><b>${t('sortie.enemySide')}</b></div>
                        <div class="s-air-loss-row"><span class="s-air-loss-cell friendly">${planeCell(p.playerFighter)}</span><span class="s-air-kind fighter" title="${esc(t('sortie.fighterAbbr'))}">${t('sortie.fighterAbbr')}</span><span class="s-air-loss-cell enemy">${planeCell(p.enemyFighter)}</span></div>
                        <div class="s-air-loss-row"><span class="s-air-loss-cell friendly">${planeCell(p.playerBomber)}</span><span class="s-air-kind bomber" title="${esc(t('sortie.bomberAbbr'))}">${t('sortie.bomberAbbr')}</span><span class="s-air-loss-cell enemy">${planeCell(p.enemyBomber)}</span></div>
                    </div>${taihaHtml}
                </div>
                ${nightHtml}
            </div>
        </div>`;
    const nightObserved = nightObservedOf(info);
    // 底部定版：左欄固定五項系統訊號，右欄固定掉落格；掉落內容只在結算後出現。
    const dropChip = info.hasResult && info.drop
        ? `<div class="s-drop-chip sakura-drop ${info.dropIsNew ? 'new' : 'owned'}" role="group" aria-label="${esc(info.drop)}" title="${esc(`${t('sortie.dropTitle')}：${info.drop}`)}">
                <span class="sakura-drop-icon">${sakuraAnchorHtml(info.dropIsNew)}</span>
                <span class="sakura-drop-name">${esc(info.drop)}</span>
              </div>`
        : '';
    // 演習沒有掉落：右欄改成夜戰目標，只在日戰結束、夜戰開始前顯示（之後評級格已是夜戰後的預測）。
    let rightSlot: string;
    if (!isSortie) {
        const fleets = info.resultFleets;
        const enemy = fleets ? [...fleets.enemyMain, ...fleets.enemyEscort] : [];
        const beforeNight = !!fleets && !info.hasResult && !nightObserved;
        const allSunk = enemy.length > 0 && enemy.every(ship => ship.sunk);
        rightSlot = practiceNightHtml(
            beforeNight && (info.midnightFlag || allSunk)
                ? nightRankTargets([...fleets!.playerMain, ...fleets!.playerEscort].filter(ship => !ship.escaped), enemy)
                : null,
            allSunk,
        );
    } else {
        // 道具掉落與持有數：reducer 已處理同一筆結算，持有數已含這次掉落。
        const dropItems = info.hasResult ? (info.useItemDrops ?? []).map(id => ({
            name: useItemDisplayName(id, getLang(), state.useItemName(id)),
            held: state.useItemCount(id),
        })) : [];
        rightSlot = sortieDropSlotHtml(dropChip, dropItems);
    }
    html += `<div class="s-action-rail with-system">
            ${rail.html}
            ${rightSlot}
          </div>`;
    return { html, openTacticalCard };
}
