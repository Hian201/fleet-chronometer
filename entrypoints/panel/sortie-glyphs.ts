// 出擊面板的圖示字串：戰術素材、Boss 節點、陣形圖、櫻錨，以及陣形 id 對應的文案 key。
// 純字串函式，不依賴狀態與 DOM，出擊各分區共用。
import { esc } from '@/utils/html-escape';
import { t } from '@/utils/ui-i18n';
import { formationRects } from '@/utils/formation-geometry';

// 出擊定版使用的戰術素材。這些圖檔是 extension 的公開資產，正式 panel 與離線預覽
// 共用同一套來源，避免預覽畫得出來、正式頁卻退回文字圓點。風格規範見
// docs/design-guidelines.md §5.1；除非使用者明確指示，panel 系統圖示一律沿用擬真剪影。
export const tacticalIcon = (file: string) => `/icons/tactical/${file}`;
export const bossNodeSvg = (letter: string) => `<svg class="s-boss-node-svg" viewBox="0 0 100 120"
    preserveAspectRatio="xMidYMid meet" role="presentation" aria-hidden="true" focusable="false">
    <path class="s-boss-head" d="M 50 114 C 23 114 5 95 5 66 C 5 44 16 29 29 22 C 26 15 20 8 14 3 C 27 6 37 16 42 28 C 45 27 48 26 50 26 C 52 26 55 27 58 28 C 63 16 73 6 86 3 C 80 8 74 15 71 22 C 84 29 95 44 95 66 C 95 95 77 114 50 114 Z" />
    <text class="s-boss-letter" x="50" y="86" text-anchor="middle">${esc(letter)}</text>
  </svg>`;
export const searchRadarHtml = () => `<svg class="s-system-glyph search" viewBox="0 0 24 24" role="img" aria-label="${esc(t('sortie.detection'))}" focusable="false">
    <circle class="search-ring outer" cx="12" cy="12" r="10" />
    <circle class="search-ring middle" cx="12" cy="12" r="6.8" />
    <circle class="search-ring inner" cx="12" cy="12" r="3.6" />
    <path class="search-grid" d="M 12 2 L 12 22 M 2 12 L 22 12" />
    <path class="search-sweep" d="M 12 12 L 20.8 7 A 10 10 0 0 1 22 12 Z" />
    <path class="search-needle" d="M 12 12 L 20.8 7" />
    <circle class="search-blip" cx="17.2" cy="8.4" r="1.15" />
    <circle class="search-center" cx="12" cy="12" r="1.3" />
  </svg>`;
export const aaciGunHtml = () => `<span class="s-system-glyph aaci"><img class="aaci-gun-raster" src="${tacticalIcon('bofors-40mm-aaci-mirrored.png')}" alt="${esc(t('sortie.aaciRail'))}" /></span>`;
export const lbasAircraftHtml = () => `<span class="s-system-glyph lbas"><img class="lbas-aircraft-raster" src="${tacticalIcon('b25-lbas-support.png')}" alt="${esc(t('sortie.lbas'))}" /></span>`;
export const supportAircraftHtml = (kind: 'air' | 'shell' | 'torpedo' | 'asw' | 'none') => {
    if (kind === 'air') return `<span class="s-system-glyph support-air"><img class="support-aircraft-raster" src="${tacticalIcon('comet-air-support.png')}" alt="${esc(t('sortie.supportKindAir'))}" /></span>`;
    if (kind === 'asw') return `<span class="s-system-glyph support-asw"><img class="support-asw-raster" src="${tacticalIcon('ka2-asw-support.png')}" alt="${esc(t('sortie.supportKindAsw'))}" /></span>`;
    if (kind === 'torpedo') return `<span class="s-system-glyph support-torpedo"><img class="support-torpedo-raster" src="${tacticalIcon('knox-torpedo-support.png')}" alt="${esc(t('sortie.supportKindTorpedo'))}" /></span>`;
    return `<span class="s-system-glyph support-shell"><img class="support-ship-raster" src="${tacticalIcon('yamato-north-style.png')}" alt="${esc(t('sortie.supportKindShelling'))}" /></span>`;
};
export const crescentHtml = () => `<img class="s-night-moon" src="${tacticalIcon('brass-crescent.png')}" alt="" aria-hidden="true" />`;
export const formationSvgHtml = (id: number) => {
    const dots = formationRects(id);
    const marks = `<g transform="translate(31 31) scale(.82) translate(-31 -31)">${dots.map(([x, y]) => `<rect x="${x}" y="${y}" width="6" height="6" rx="1" />`).join('')}</g>`;
    return `<svg class="s-formation-icon" viewBox="0 0 62 62" role="img" aria-label="${esc(t('sortie.formationAria'))}" focusable="false"><circle cx="31" cy="31" r="27" fill="none" stroke="currentColor" stroke-width="3" />${marks}</svg>`;
};
export const sakuraAnchorHtml = (isNew: boolean) => {
    const label = esc(t(isNew ? 'sortie.sakuraNew' : 'sortie.sakuraOwned'));
    const file = isNew ? 'sakura-anchor-new.png' : 'sakura-anchor-owned.png';
    return `<img class="s-sakura-anchor ${isNew ? 'new' : 'owned'}" src="${tacticalIcon(file)}" alt="${label}" draggable="false" />`;
};
export const FORMATION_KEYS: Record<number, string> = {
    1: 'form.single', 2: 'form.double', 3: 'form.ring', 4: 'form.ladder', 5: 'form.abreast', 6: 'form.vigilant',
    11: 'form.cruise1', 12: 'form.cruise2', 13: 'form.cruise3', 14: 'form.cruise4',
};
