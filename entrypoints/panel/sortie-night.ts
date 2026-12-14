// 出擊面板夜戰區：夜戰裝備（探照燈、夜偵、照明彈）、友軍艦隊按鈕與夜戰進入欄位的 HTML。
import { esc, gearIconHtml } from '@/utils/html-escape';
import { t } from '@/utils/ui-i18n';
import type { GameState } from '@/utils/state';
import type { BattleInfoView } from '@/utils/battle-types';
import { crescentHtml } from './sortie-glyphs';

export function nightObservedOf(info: BattleInfoView): boolean {
    // `api_active_deck[1]` 是連合艦隊夜戰主／伴隊的權威來源；舊資料沒有此欄位時，
    // 才退回交戰事件作為相容顯示，不能把「沒有造成傷害」誤畫成另一個艦隊。
    return info.nightObserved
        ?? !!info.timeline?.phases.some(phase => phase.kind === 'nightShelling');
}

/** friendlyFleetHtml 由呼叫端先畫好（友軍按鈕與戰術卡同屬夜戰裝備列）。 */
export function sortieNightHtml(state: GameState, info: BattleInfoView, friendlyFleetHtml: string): string {
    const night = info.nightEffects;
    const nightObserved = nightObservedOf(info);
    const nightTargetIndices = (info.timeline?.phases ?? [])
        .filter(phase => phase.kind === 'nightShelling')
        .flatMap(phase => phase.events)
        .filter(event => event.defenderSide === 'enemy' && Number.isSafeInteger(event.defenderIndex))
        .map(event => event.defenderIndex as number);
    const fallbackNightTargetMain = nightTargetIndices.some(index => index < 6);
    const fallbackNightTargetEscort = nightTargetIndices.some(index => index >= 6);
    const nightTargetMain = info.nightTarget
        ? info.nightTarget === 'main' : fallbackNightTargetMain;
    const nightTargetEscort = info.nightTarget
        ? info.nightTarget === 'escort' : fallbackNightTargetEscort;
    const nightTargetKnown = info.nightTarget
        ? info.nightTarget !== 'unknown' : fallbackNightTargetMain || fallbackNightTargetEscort;
    const nightTargetEstimated = !!info.nightTargetEstimated && !nightObserved;
    // 月亮與主隊／伴隨是固定欄位，和夜偵、探照燈、照明彈一樣不能因為本節點沒有
    // 夜戰而移除；沒有夜戰時只轉暗，避免日戰畫面改變欄位位置。
    const showNightEntry = true;
    const nightEntryUnavailable = !info.midnightFlag && !nightObserved && !info.nightTarget;
    const nightEntryTitle = nightEntryUnavailable
        ? t('sortie.nightEntryNone')
        : nightTargetEstimated
            ? t('sortie.nightEntryEstimated')
            : !nightObserved
                ? t('sortie.nightEntryUnconfirmed')
                : !nightTargetKnown
                    ? t('sortie.nightEntryTargetUnknown')
                    : t('sortie.nightEntryTargetKnown');
    const nightEffectHtml = (kind: string, mst: number, short: string, label: string, active: boolean | undefined) =>
        `<span class="s-night-effect ${kind} ${active === undefined ? 'unknown' : active ? 'on' : 'off'}" title="${esc(t('sortie.nightEffectTitle', { label, state: t(active === undefined ? 'sortie.nightStateUnknown' : active ? 'sortie.nightStateOn' : 'sortie.nightStateOff') }))}">${gearIconHtml(state.gearIconId(mst), short)}</span>`;
    // 夜間觸接沿用該場夜戰封包明示的我方飛機 master；未觸接或舊資料缺欄位時，
    // 才退回夜偵通用圖示。這樣不同夜偵不會被錯畫成固定 102。
    const nightReconMst = info.nightTouchPlane && info.nightTouchPlane > 0
        ? info.nightTouchPlane : 102;
    const nightEntryHtml = !showNightEntry ? '' : `<span class="s-night-entry-group${!nightTargetKnown ? ' unknown' : ''}${nightTargetEstimated ? ' estimated' : ''}${nightEntryUnavailable ? ' unavailable' : ''}"
            title="${esc(nightEntryTitle)}" role="group" aria-label="${esc(t('sortie.nightEntryAria'))}">
            <span class="s-night-entry-moon">${crescentHtml()}</span>
            <span class="s-night-entry-cells">
              <span class="s-night-entry-cell main${nightTargetMain ? ' active' : ''}"><i></i><span>${esc(t('sortie.mainFleet'))}</span></span>
              <span class="s-night-entry-cell escort${nightTargetEscort ? ' active' : ''}"><i></i><span>${esc(t('sortie.escortFleet'))}</span></span>
            </span>
          </span>`;
    return `<div class="s-night-effects" aria-label="${esc(t('sortie.nightEffectsAria'))}">
            <div class="s-night-equipment-list">
              ${nightEffectHtml('searchlight', 74, t('sortie.nightShortSearchlight'), t('ov.slBattleNightSearchlight'), nightObserved ? night?.searchlight : undefined)}
              ${nightEffectHtml('night-contact', nightReconMst, t('sortie.nightShortRecon'), t('ov.slBattleNightRecon'), nightObserved ? night?.nightRecon : undefined)}
              ${nightEffectHtml('star-shell', 101, t('sortie.nightShortStarShell'), t('ov.slBattleNightStarShell'), nightObserved ? night?.starShell : undefined)}
              ${friendlyFleetHtml}
            </div>${nightEntryHtml}
          </div>`;
}
