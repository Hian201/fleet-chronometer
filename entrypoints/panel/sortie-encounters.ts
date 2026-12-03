// 出擊面板「節點曾遇敵編成」：駛入下一點、戰鬥封包還沒到（選陣形前）時，戰況區改顯示這一點
// 過去遇過的敵編成。資料只讀 db.sorties（＋sortieBills 的難度），彙整規則見 utils/node-encounters.ts。
// 這裡只組 HTML 字串；DB 讀取與 DOM 保留由 main.ts 負責。
import { esc } from '@/utils/html-escape';
import { t } from '@/utils/ui-i18n';
import { formatDate, formatShortDate } from '@/utils/date-format';
import { splitEnemyTier, type EncounterPattern, type EncounterSummary } from '@/utils/node-encounters';

export interface EncounterNames {
    shipName(mst: number): string;
    shipStype(mst: number): number;
    shipStypeLabel(mst: number): string;
    enemyTier(mst: number): string;
    formationLabel(id: number): string;
    formationSvg(id: number): string;
}

/** 一個要預覽的節點：一般戰鬥點只有一個，能動分歧有幾個候選就有幾個。 */
export interface EncounterTarget {
    nodeId: number;
    letter: string;
    summary: EncounterSummary;
}

const SUB_STYPES = new Set([13, 14]);
const CARRIER_STYPES = new Set([7, 11, 18]);

function shipChipHtml(mst: number, names: EncounterNames): string {
    const raw = names.shipName(mst);
    const { base, tier } = splitEnemyTier(raw, names.enemyTier(mst));
    const stype = names.shipStypeLabel(mst);
    const full = tier && base === raw ? `${raw} ${tier}` : raw;
    const tip = `${stype ? `${stype} ` : ''}${full} (#${mst})`;
    return `<span class="s-enc-ship" title="${esc(tip)}"><span class="s-enc-sn">${esc(base)}</span>${tier ? `<em class="s-enc-tier">${esc(tier)}</em>` : ''}</span>`;
}

function shipsHtml(main: readonly number[], escort: readonly number[], names: EncounterNames): string {
    const grid = (ids: readonly number[]) => `<div class="s-enc-ships">${ids.filter(id => id > 0).map(id => shipChipHtml(id, names)).join('')}</div>`;
    if (!escort.length) return grid(main);
    return `${grid(main)}<span class="s-enc-sub">${esc(t('sortie.escortFleet'))}</span>${grid(escort)}`;
}

/** 卡上看得到的內容（陣形＋敵艦顯示名）；用來替撞名但 id 不同的編成加上形態編號。 */
export function encounterVisibleKey(p: EncounterPattern, names: EncounterNames): string {
    const label = (ids: readonly number[]) => ids.map(id => names.shipName(id)).join('/');
    return `${p.formation ?? ''}|${label(p.enemyIds)}|${label(p.enemyIdsEscort)}`;
}

function patternCardHtml(p: EncounterPattern, names: EncounterNames, now: number): string {
    const form = p.formation
        ? `<span class="s-enc-form">${names.formationSvg(p.formation)}<b>${esc(names.formationLabel(p.formation))}</b></span>`
        : '';
    const variant = p.variant
        ? `<span class="s-enc-variant" title="${esc(t('sortie.encVariantTitle', { ids: [...p.enemyIds, ...p.enemyIdsEscort].map(id => `#${id}`).join(' ') }))}">${esc(t('sortie.encVariant', { n: p.variant }))}</span>`
        : '';
    return `<div class="s-enc-card">
        <div class="s-enc-card-h">${form}${variant}${p.deckName ? `<span class="s-enc-deck">${esc(p.deckName)}</span>` : ''}<span class="s-enc-meta" title="${esc(t('sortie.encLastSeen', { date: formatDate(p.lastTs) }))}"><span class="s-enc-date">${esc(formatShortDate(p.lastTs, now))}</span><span class="s-enc-cnt">×${p.count}</span></span></div>
        ${shipsHtml(p.enemyIds, p.enemyIdsEscort, names)}
      </div>`;
}

function previewCardHtml(preview: readonly { shipIds: number[] }[], names: EncounterNames): string {
    const ids = preview.flatMap(d => d.shipIds);
    return `<div class="s-enc-card now">
        <div class="s-enc-card-h"><span class="s-enc-now">${esc(t('sortie.encPreviewNow'))}</span></div>
        ${shipsHtml(ids, [], names)}
      </div>`;
}

function tagsHtml(ids: readonly number[], names: EncounterNames): string {
    const stypes = ids.map(id => names.shipStype(id));
    return [
        stypes.some(s => SUB_STYPES.has(s)) ? `<span class="s-enc-tag">${esc(t('sortie.encHasSub'))}</span>` : '',
        stypes.some(s => CARRIER_STYPES.has(s)) ? `<span class="s-enc-tag">${esc(t('sortie.encHasCarrier'))}</span>` : '',
    ].join('');
}

/** 活動海域的過濾範圍標示（甲・G2／難度未詳・全段數…）；一般海域為空字串。 */
export function encounterScopeLabel(summary: EncounterSummary, diffLabel: string, gaugeNum: number | undefined): string {
    const parts: string[] = [];
    if (summary.difficultyScope === 'match' && diffLabel) parts.push(diffLabel);
    else if (summary.difficultyScope === 'unknown') parts.push(t('sortie.encDiffUnknown'));
    else if (summary.difficultyScope === 'all') parts.push(t('sortie.encDiffAll'));
    if (summary.gaugeScope === 'match' && gaugeNum !== undefined) parts.push(`G${gaugeNum}`);
    else if (summary.gaugeScope === 'all') parts.push(t('sortie.encGaugeAll'));
    return parts.join('・');
}

function listHtml(target: EncounterTarget, names: EncounterNames, now: number, preview: readonly { shipIds: number[] }[]): string {
    const cards = target.summary.patterns.map(p => patternCardHtml(p, names, now)).join('');
    const previewHtml = preview.length ? previewCardHtml(preview, names) : '';
    if (!cards) {
        return `${previewHtml}<p class="s-enc-empty-msg"><b>${esc(t('sortie.encEmpty'))}</b>${esc(t('sortie.encEmptyBody'))}</p>`;
    }
    return previewHtml + cards;
}

const allShipIds = (target: EncounterTarget, preview: readonly { shipIds: number[] }[]) => [
    ...preview.flatMap(d => d.shipIds),
    ...target.summary.patterns.flatMap(p => [...p.enemyIds, ...p.enemyIdsEscort]),
];

/**
 * 戰鬥點（一個 target）或能動分歧（多個 target）的內容。
 * @param kindLabel 單一戰鬥點的節點種類文字（沒有紀錄時用於標題）。
 */
export function encountersBodyHtml(opts: {
    targets: readonly EncounterTarget[];
    kindLabel: string;
    preview: readonly { shipIds: number[] }[];
    scope: (summary: EncounterSummary) => string;
    names: EncounterNames;
    now: number;
}): string {
    const { targets, names, now, preview } = opts;
    const scopeHtml = (s: EncounterSummary) => {
        const label = opts.scope(s);
        return label ? `<span class="s-enc-scope">${esc(label)}</span>` : '';
    };
    if (targets.length === 1) {
        const target = targets[0];
        const title = target.summary.patterns.length
            ? t('sortie.encRecorded', { patterns: target.summary.patterns.length, runs: target.summary.runs })
            : t('sortie.encNode', { node: target.letter, kind: opts.kindLabel });
        return `<div class="s-enc-head">
            ${target.summary.patterns.length ? `<span class="s-enc-node">${esc(target.letter)}</span>` : ''}
            <span class="s-enc-title">${esc(title)}</span>
            <span class="s-enc-tags">${tagsHtml(allShipIds(target, preview), names)}</span>${scopeHtml(target.summary)}
          </div>
          <div class="s-enc-list">${listHtml(target, names, now, preview)}</div>`;
    }
    const tabs = targets.map((target, i) =>
        `<button type="button" class="s-enc-tab${i === 0 ? ' on' : ''}" role="tab" aria-selected="${i === 0}" data-enc-tab="${i}">${esc(t('sortie.encBranchTo', { node: target.letter }))}</button>`).join('');
    const sides = targets.map((target, i) =>
        `<span class="s-enc-tags" data-enc-pane="${i}"${i === 0 ? '' : ' hidden'}>${tagsHtml(allShipIds(target, []), names)}${scopeHtml(target.summary)}</span>`).join('');
    const panes = targets.map((target, i) =>
        `<div class="s-enc-list" role="tabpanel" data-enc-pane="${i}"${i === 0 ? '' : ' hidden'}>${listHtml(target, names, now, [])}</div>`).join('');
    return `<div class="s-enc-head branch"><span class="s-enc-branch-tabs" role="tablist">${tabs}</span>${sides}</div>${panes}`;
}

/** 非戰鬥點（資源、渦潮、無事…）：只說明該點性質，不預測後續路線。 */
export function encountersNodeOnlyHtml(letter: string, kindLabel: string, body: string): string {
    return `<div class="s-enc-head"><span class="s-enc-title">${esc(t('sortie.encNode', { node: letter, kind: kindLabel }))}</span></div>
      <p class="s-enc-empty-msg">${esc(body)}</p>`;
}
