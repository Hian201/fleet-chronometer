// 出擊面板的系統訊號列：支援艦隊、基地航空隊、索敵、觸接、對空砲火五格，
// 與夜戰裝備列上的友軍艦隊按鈕；戰術卡的展開狀態由呼叫端持有，這裡只依傳入值決定樣式。
import { esc, gearIconHtml } from '@/utils/html-escape';
import { t } from '@/utils/ui-i18n';
import type { GameState } from '@/utils/state';
import type { BattleInfoView } from '@/utils/battle-types';
import {
    sortieFriendlyHoverHtml, sortieFriendlyRosterHoverHtml, sortieLbasHoverHtml, sortieSupportAriaLabel, sortieSupportHoverHtml,
} from './sortie-tactical-hover';
import { aaciGunHtml, lbasAircraftHtml, searchRadarHtml, supportAircraftHtml, tacticalIcon } from './sortie-glyphs';

export type TacticalCardKind = 'support' | 'lbas' | 'friendly';

// shipName() 查無譯名或 master 時會回傳 '?'，不能只靠 `||` 判斷缺名，否則編號後備永遠不會生效。
const resolveShipOrFallback = (state: GameState, mst: number | undefined, fallbackId: number) => {
    const name = mst && mst > 0 ? state.shipName(mst) : '';
    return name && name !== '?' ? name : (fallbackId > 0 ? `#${fallbackId}` : '?');
};
const mapEnemyTargets = (
    state: GameState,
    ids: number[],
    targets?: readonly { damage: number; crit: boolean; sunk: boolean }[],
) => ids.map((id, i) => ({
    name: resolveShipOrFallback(state, id, id),
    damage: targets?.[i]?.damage ?? 0,
    crit: targets?.[i]?.crit ?? false,
    sunk: targets?.[i]?.sunk ?? false,
}));

function friendlyOf(info: BattleInfoView) {
    return {
        friendly: info.friendly ?? null,
        friendlyFleet: info.friendlyFleetIds?.length ? info.friendlyFleetIds : null,
    };
}

export function sortieFriendlyFleetHtml(state: GameState, info: BattleInfoView, openTacticalCard: TacticalCardKind | null): string {
    const { friendly, friendlyFleet } = friendlyOf(info);
    const friendlyFleetShipNames = friendlyFleet?.map(id => resolveShipOrFallback(state, id, id)).filter(Boolean) ?? [];
    const friendlyFleetNames = friendlyFleetShipNames.join('\n');
    const friendlyHoverBody = friendly
        ? sortieFriendlyHoverHtml(
            friendly,
            friendly.ships.map(s => ({ name: resolveShipOrFallback(state, s.mst, s.mst), damage: s.damage, crit: s.crit })),
            friendly.targetFleet === 'escort' && info.enemyIdsEscort.length
                ? mapEnemyTargets(state, info.enemyIdsEscort, friendly.targets.escort)
                : friendly.targetFleet === 'main'
                    ? mapEnemyTargets(state, info.enemyIds, friendly.targets.main)
                    : [],
        )
        : friendlyFleet
            ? sortieFriendlyRosterHoverHtml(friendlyFleetShipNames)
            : '';
    const friendlyOpen = !!friendlyHoverBody && openTacticalCard === 'friendly';
    const friendlyAria = friendlyFleet
        ? t('sortie.friendlyFleetTitle', { ships: friendlyFleetNames })
        : friendly
            ? t('sortie.friendlyFleetUnknownRosterTitle', { damage: friendly.damage })
            : t('sortie.friendlyFleetNone');
    // 觀測到友軍（不論只有名單或已有戰果）一律走戰術卡；未出現時只留原生 title。
    return friendlyHoverBody
        ? `<span class="s-friendly-fleet on${friendlyOpen ? ' tac-open' : ''}">
                <button type="button" class="s-tac-btn" data-tac-toggle="friendly" aria-expanded="${friendlyOpen}" aria-controls="s-tac-card-friendly" aria-label="${esc(friendlyAria)}">
                  <img src="${tacticalIcon('friendly-anchor.png')}" alt="" aria-hidden="true" />
                </button>
                <div id="s-tac-card-friendly" class="s-friendly-hover s-tac-card" role="region" aria-label="${esc(t('sortie.tacHeadFriendly'))}">${friendlyHoverBody}</div>
              </span>`
        : `<span class="s-friendly-fleet off" role="img" aria-label="${esc(friendlyAria)}" title="${esc(friendlyAria)}">
                <img src="${tacticalIcon('friendly-anchor.png')}" alt="" aria-hidden="true" />
              </span>`;
}

/** 回傳系統列 HTML，以及清掉已無對應資料的戰術卡展開狀態之後的值。 */
export function sortieSystemRailHtml(
    state: GameState,
    info: BattleInfoView,
    openTacticalCard: TacticalCardKind | null,
): { html: string; openTacticalCard: TacticalCardKind | null } {
    const { friendly, friendlyFleet } = friendlyOf(info);
    const support = info.support;
    const supportKind = support?.kind === 'air' ? 'air' : support?.kind === 'asw' ? 'asw' : support?.kind === 'torpedo' ? 'torpedo' : support ? 'shell' : 'none';
    const resolveSupportShips = (ids: number[]) =>
        ids.map(id => resolveShipOrFallback(state, state.ships.get(id)?.api_ship_id, id));
    const supportShipNames = support ? resolveSupportShips(support.shipIds) : [];
    const supportTitle = !support ? t('sortie.supportFleetTitle') : sortieSupportAriaLabel(support, supportShipNames);
    const supportWaveDisplays = support?.waves?.map(w => ({
        phase: w.phase,
        kind: w.kind,
        deckId: w.deckId,
        damage: w.damage,
        shipNames: resolveSupportShips(w.shipIds),
        ...(w.air ? { air: w.air } : {}),
        enemies: {
            main: mapEnemyTargets(state, info.enemyIds, w.targets.main),
            escort: mapEnemyTargets(state, info.enemyIdsEscort, w.targets.escort),
        },
    }));
    const supportHover = support
        ? sortieSupportHoverHtml(support, supportShipNames, {
            main: mapEnemyTargets(state, info.enemyIds, support.targets?.main),
            escort: mapEnemyTargets(state, info.enemyIdsEscort, support.targets?.escort),
        }, supportWaveDisplays)
        : '';
    const lbas = info.lbas;
    const lbasTitle = !lbas ? t('sortie.lbasNotSent') : t('sortie.lbasTitle', { sent: lbas.sent, lost: lbas.lost, damage: lbas.damage });
    const lbasHover = lbas
        ? sortieLbasHoverHtml(lbas, {
            main: mapEnemyTargets(state, info.enemyIds, lbas.targets.main),
            escort: mapEnemyTargets(state, info.enemyIdsEscort, lbas.targets.escort),
        })
        : '';
    // 目前沒有對應資料時清掉展開狀態，避免切場後殘留舊的 openTacticalCard。
    if ((openTacticalCard === 'support' && !support)
        || (openTacticalCard === 'lbas' && !lbas)
        || (openTacticalCard === 'friendly' && !friendly && !friendlyFleet)) {
        openTacticalCard = null;
    }
    const contactFriendMst = info.touchPlane[0] > 0 ? info.touchPlane[0] : 0;
    const contactFriendName = contactFriendMst ? state.gearName(contactFriendMst) : t('sortie.contactFriendPlane');
    const contactFriendIcon = contactFriendMst ? gearIconHtml(state.gearIconId(contactFriendMst), t('sortie.contactFriendShort')) : `<span class="s-contact-fallback">${esc(t('sortie.contactFriendFallback'))}</span>`;
    const contactFriendHover = t('sortie.contactFriendHover', { name: contactFriendName });
    const contactEnemyHover = t('sortie.contactEnemyHover');
    const hasFriendlyContact = info.touchPlane[0] > 0;
    const hasEnemyContact = info.touchPlane[1] > 0;
    const contactState = hasFriendlyContact || hasEnemyContact ? 'on' : 'off';
    const contactGlyph = hasFriendlyContact && hasEnemyContact
        ? `<span class="s-system-glyph contact-both" role="group" tabindex="0" aria-label="${esc(t('sortie.contactBothAria'))}"><span class="contact-sub friendly">${contactFriendIcon}</span><span class="contact-sub enemy"><img class="deepsea-aircraft-raster" src="${tacticalIcon('deepsea-carrier-aircraft.png')}" alt="${esc(t('sortie.deepseaAircraftAlt'))}" /></span><span class="s-contact-hover both"><span>${esc(contactFriendHover)}</span><span>${esc(contactEnemyHover)}</span></span></span>`
        : hasFriendlyContact
            ? `<span class="s-system-glyph contact-single friendly" role="img" tabindex="0" aria-label="${esc(contactFriendHover)}">${contactFriendIcon}<span class="s-contact-hover">${esc(contactFriendHover)}</span></span>`
            : hasEnemyContact
                ? `<span class="s-system-glyph contact-single enemy" role="img" tabindex="0" aria-label="${esc(contactEnemyHover)}"><img class="deepsea-aircraft-raster" src="${tacticalIcon('deepsea-carrier-aircraft.png')}" alt="${esc(t('sortie.deepseaAircraftAlt'))}" /><span class="s-contact-hover">${esc(contactEnemyHover)}</span></span>`
                : '<span class="s-system-glyph contact-none" aria-hidden="true">—</span>';
    const systemSignal = (kind: string, glyph: string, label: string, value: string, stateName: 'on' | 'off' | 'warn', title: string, hover = '', ariaLabel = '', tacKind?: 'support' | 'lbas') => {
        // 有主題浮層時不掛原生 title，否則兩個提示同時出現、內容重複；浮層由鍵盤焦點也能打開。
        const titleAttr = hover || !title ? '' : ` title="${esc(title)}"`;
        const focusAttr = hover ? ` tabindex="0" role="group" aria-label="${esc(ariaLabel || title)}"` : '';
        const copyHtml = kind === 'contact' ? '' : `<span class="s-system-copy"><span class="s-system-label">${esc(label)}</span>${value ? `<b class="s-system-val">${esc(value)}</b>` : ''}</span>`;
        if (tacKind && hover) {
            const isOpen = openTacticalCard === tacKind;
            const cardLabel = tacKind === 'lbas' ? t('sortie.tacHeadLbas') : t('sortie.supportFleetTitle');
            return `<div class="s-system-signal ${kind} ${stateName}${isOpen ? ' tac-open' : ''}">
                    <button type="button" class="s-tac-btn" data-tac-toggle="${tacKind}" aria-expanded="${isOpen}" aria-controls="s-tac-card-${tacKind}" aria-label="${esc(ariaLabel || cardLabel)}">${glyph}${copyHtml}</button>
                    <div id="s-tac-card-${tacKind}" class="s-system-hover s-tac-card" role="region" aria-label="${esc(cardLabel)}">${hover}</div>
                  </div>`;
        }
        return `<div class="s-system-signal ${kind} ${stateName}"${titleAttr}${focusAttr}>${glyph}${copyHtml}${hover ? `<span class="s-system-hover">${hover}</span>` : ''}</div>`;
    };
    const searchState = info.search === 'success' ? 'on' : info.search === 'failed' ? 'warn' : 'off';
    const searchValue = info.search === 'success' ? t('sortie.searchSuccess')
        : info.search === 'failed' ? t('sortie.searchFailed') : '';
    const searchTitle = info.search === 'success' ? t('sortie.searchSuccessTitle')
        : info.search === 'failed' ? t('sortie.searchFailedTitle') : t('sortie.detection');
    const supportRailLabel = support
        ? t(support.kind === 'air' ? 'sortie.supportRailAir' : support.kind === 'asw' ? 'sortie.supportRailAsw' : support.kind === 'torpedo' ? 'sortie.supportRailTorpedo' : 'sortie.supportRailShelling')
        : t('sortie.supportRailNone');
    const aaciValue = info.aaci > 0 ? `Typ ${info.aaci}` : '';
    const aaciDetails = info.aaciDetails ?? [];
    const aaciShipLabel = (detail: typeof aaciDetails[number]): string => {
        const ship = detail.shipId ? state.ships.get(detail.shipId) : undefined;
        const localized = ship?.api_ship_id ? state.shipName(ship.api_ship_id) : detail.shipMst ? state.shipName(detail.shipMst) : '';
        if (localized) return localized;
        if (detail.position > 0) {
            return t(detail.fleet === 'escort' ? 'sortie.aaciEscortPosition' : 'sortie.aaciMainPosition', { n: detail.position });
        }
        return t('sortie.aaciUnknownShip');
    };
    const aaciGearLabel = (detail: typeof aaciDetails[number]): string => {
        if (!detail.gearMst.length) return t('sortie.aaciUnknownEquipment');
        return detail.gearMst.map(mst => state.gearName(mst) || t('sortie.aaciGearUnknown', { n: mst })).join(' ＋ ');
    };
    const aaciGearHoverHtml = (detail: typeof aaciDetails[number]): string => {
        if (!detail.gearMst.length) return `<span class="s-aaci-equipment-label">${esc(t('sortie.aaciUnknownEquipment'))}</span>`;
        return [
            `<span class="s-aaci-equipment-label">${esc(t('sortie.aaciEquipment'))}</span>`,
            ...detail.gearMst.map(mst => `<span class="s-aaci-gear">・${esc(state.gearName(mst) || t('sortie.aaciGearUnknown', { n: mst }))}</span>`),
        ].join('');
    };
    const aaciHoverHtml = info.aaci > 0 && aaciDetails.length
        ? aaciDetails.map(detail => `<span class="s-aaci-header"><b>${esc(aaciShipLabel(detail))}</b>・Typ ${detail.type}</span>${aaciGearHoverHtml(detail)}`).join('')
        : '';
    const aaciHoverTitle = info.aaci > 0
        ? [
            `${t('sortie.aaciTitlePrefix')}: ${aaciValue}`,
            ...aaciDetails.flatMap(detail => [
                `${aaciShipLabel(detail)}・Typ ${detail.type}`,
                `${t('sortie.aaciEquipment')}${aaciGearLabel(detail)}`,
            ]),
        ].join('\n')
        : `${t('sortie.aaciTitlePrefix')}: ${t('sortie.none')}`;
    const html = `<div class="s-system-rail" aria-label="${esc(t('sortie.systemRailAria'))}">
            ${systemSignal('support', supportAircraftHtml(supportKind), supportRailLabel, '', support ? 'on' : 'off', support ? '' : supportTitle, supportHover, support ? supportTitle : '', support ? 'support' : undefined)}
            ${systemSignal('lbas', lbasAircraftHtml(), lbas ? t('sortie.lbasArrived') : t('sortie.lbas'), '', lbas ? 'on' : 'off', lbas ? '' : lbasTitle, lbasHover, lbas ? lbasTitle : '', lbas ? 'lbas' : undefined)}
            ${systemSignal('search', searchRadarHtml(), '', searchValue, searchState, searchTitle)}
            ${systemSignal('contact', contactGlyph, t('sortie.contact'), '', contactState, contactState === 'on' ? '' : t('sortie.contactNone'))}
            ${systemSignal('aaci', aaciGunHtml(), info.aaci > 0 ? '' : t('sortie.aaciRail'), aaciValue, info.aaci > 0 ? 'on' : 'off', aaciHoverTitle, aaciHoverHtml)}
          </div>`;
    return { html, openTacticalCard };
}
