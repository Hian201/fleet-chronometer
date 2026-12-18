import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { itemCatalog, itemMatches } from '../utils/item-catalog';

const panelHtml = readFileSync(new URL('../entrypoints/panel/index.html', import.meta.url), 'utf8');
const panelMain = readFileSync(new URL('../entrypoints/panel/main.ts', import.meta.url), 'utf8');
const general = readFileSync(new URL('../entrypoints/panel/general.ts', import.meta.url), 'utf8');
const css = panelHtml.slice(panelHtml.indexOf('<style>') + 7, panelHtml.indexOf('</style>'));

describe('一般分頁', () => {
    it('把港務、任務、道具放在可切換且固定高度的區域', () => {
        expect(panelHtml).toContain('id="general-nav"');
        expect(panelHtml).toContain('id="general-harbor"');
        expect(panelHtml).toContain('id="general-quests" hidden');
        expect(panelHtml).toContain('id="general-items" hidden');
        expect(css).toMatch(/#tabpanel\.has-general\s*\{[^}]*overflow:\s*hidden/);
        expect(css).toMatch(/#tabpanel\.has-general>#tab-general\.ledger\{[^}]*grid-template-rows:29\.7px minmax\(0,1fr\)/);
        expect(panelMain).toContain('mountGeneral(state, fmt, countdownText)');
    });

    it('入渠分組可切換渠位與待修，每次進入入渠都先顯示渠位', () => {
        expect(panelHtml).toContain('<div class="ledger-group-list" id="damaged" hidden></div>');
        expect(general).toContain("let dockView: DockView = 'slots';");
        expect(general).toContain("if (button.dataset.operation === 'dock') showDockSlots();");
        expect(general).toContain("if (button.dataset.page === 'harbor') showDockSlots();");
        // 切入一般分頁時同時補畫：在其他分頁期間到的事件（例如發出遠征）不會留在舊畫面。
        expect(panelMain).toContain("if (tab === 'general' && previous !== 'general') { renderGeneral.showDockSlots(); renderGeneral(); }");
        // 遊戲進入入渠畫面時自動切到入渠分組的渠位。
        expect(panelMain).toMatch(/path === 'api_get_member\/ndock'[\s\S]{0,160}if \(autoSwitch\('general', 'dock'\)\) renderGeneral\.showDock\(\);/);
        expect(general).toMatch(/function showDock\(\) \{\s*page = 'harbor';\s*operation = 'dock';\s*dockView = 'slots';/);
        // 時間欄固定寬，HP 條在不同位數的時間下仍對齊。
        expect(css).toMatch(/\.dock-row\{[^}]*grid-template-columns:17\.6px minmax\(0,1fr\) 44px 41\.8px 37\.4px 59\.4px/);
    });

    it('進入任務畫面切到任務子頁，回到母港切到母港「遠征中」分組', () => {
        expect(panelMain).toMatch(/path === 'api_get_member\/questlist'\) \{\s*if \(autoSwitch\('general', 'quest'\)\) renderGeneral\.showQuestPage\(\);/);
        expect(panelMain).toMatch(/path === 'api_port\/port'\) \{[\s\S]{0,40}if \(autoSwitch\('general', 'port'\) \|\| !manualOverride\) renderGeneral\.showHarborExped\(\);/);
        expect(general).toMatch(/function showHarborExped\(\) \{\s*page = 'harbor';\s*operation = 'exped';\s*dockView = 'slots';/);
    });

    it('八項資源只顯示圖示和數量，名稱保留給輔助說明', () => {
        expect(general).toContain("const materialKeys = ['fuel', 'ammo', 'steel', 'bauxite', 'torch', 'drum', 'devmat', 'screw']");
        expect(general).toContain('matIconHtml(key, title)');
        expect(general).toContain('aria-label=');
        expect(general).not.toContain('class="label"');
    });

    it('一般分頁以底線分頁建立層級，資源數值緊鄰所屬圖示', () => {
        expect(css).toMatch(/\.ledger-nav button\[aria-selected=true\]\s*\{[^}]*border-bottom-color:\s*var\(--brass\)[^}]*font-weight:\s*600/);
        expect(css).toMatch(/\.ledger-nav button\s*\{[^}]*display:flex[^}]*justify-content:center/);
        expect(css).toMatch(/\.ledger-group-tabs button\s*\{[^}]*display:flex[^}]*justify-content:center/);
        expect(css).toMatch(/\.ledger-item-switch button\s*\{[^}]*display:flex[^}]*justify-content:center[^}]*gap:5\.5px/);
        expect(css).toMatch(/\.ledger-nav \.count\s*\{[^}]*font-variant-numeric:tabular-nums/);
        expect(general).toContain('<span class="count">${quests.length}</span>');
        expect(general).toContain('<span class="count">${groupCounts[key]}</span>');
        expect(css).toMatch(/\.ledger-materials\s*\{[^}]*grid-template-columns:\s*repeat\(4,minmax\(0,1fr\)\)[^}]*gap:\s*2px 13\.2px/);
        expect(css).toMatch(/\.ledger-material\s*\{[^}]*display:flex[^}]*align-items:center[^}]*gap:5\.5px/);
        expect(css).toMatch(/\.ledger-material \.value\s*\{[^}]*font-size:\s*13\.2px[^}]*font-weight:\s*600[^}]*font-variant-numeric:\s*tabular-nums[^}]*text-align:\s*left/);
        expect(css).toMatch(/\.ledger-quest \.description\s*\{[^}]*font-size:\s*13\.2px[^}]*line-height:\s*1\.5/);
        expect(css).toContain('html[lang="en"] .ledger-item-grid,html[lang="ja"] .ledger-item-grid');
    });

    it('遠征、入渠和建造各自切換，建造渠依觀測資料顯示', () => {
        expect(panelHtml).toContain('id="operation-exped"');
        expect(panelHtml).toContain('id="operation-dock" hidden');
        expect(panelHtml).toContain('id="operation-build" hidden');
        expect(general).toContain('state.kdockData.map');
        expect(general).toContain('stateCode === -1');
        expect(general).toContain('state.kdockData.length');
    });

    it('遠征列左側為中性艦隊鍵帽，右側遠征編號與名稱成組並以欄距區隔', () => {
        expect(general).toContain('<div class="ledger-op exped"><span class="slot"');
        expect(general).toContain('<span class="mission"><span class="code">${esc(mm.dispNo)}</span>');
        expect(css).toMatch(/\.ledger-op\.exped\{[^}]*column-gap:12\.1px/);
        expect(css).toMatch(/\.ledger-op\.exped \.slot\{[^}]*border:1px solid var\(--line\)/);
        expect(css).toMatch(/\.ledger-op\.exped \.mission\{[^}]*column-gap:5\.5px/);
        expect(css).toMatch(/\.ledger-op\.exped \.code\{[^}]*font-variant-numeric:tabular-nums/);
    });

    it('泊地分組只在有艦隊泊地修理或給糧時出現，每隊一列、修理與給糧各一欄', () => {
        expect(panelHtml).toContain('id="operation-anchor" hidden');
        expect(panelHtml).toContain('id="anchorage"');
        expect(general).toContain("OPERATIONS.filter(key => key !== 'anchor' || upkeep.length > 0)");
        expect(general).toContain("if (!upkeep.length && operation === 'anchor') operation = 'exped'");
        expect(general).toContain('rep.active || mor.active ?');
        // 修理計時全帳號共用：倒數只放欄頭一份，各隊列放累積回復量。
        expect(general).toContain('data-interval="${REPAIR_INTERVAL_MS}"');
        expect(general).toContain('${repairGain(fleet)}');
        expect(general).toContain("t('repair.unknownAnchor')");
        // 欄頭圖示成對：吊臂＝泊地修理、冰淇淋＝給糧。
        expect(general).toContain('<img class="upkeep-icon" src="/icons/ui/dock.svg"');
        expect(general).toContain('<img class="upkeep-icon" src="/icons/ui/provision.svg"');
        expect(existsSync(new URL('../public/icons/ui/provision.svg', import.meta.url))).toBe(true);
        expect(css).toMatch(/\.ledger-group-tabs\.has-anchor\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\)\}/);
        expect(css).toMatch(/\.upkeep-row\{display:grid;grid-template-columns:25\.3px minmax\(0,1fr\) minmax\(0,1fr\)/);
        // 欄界（design-guidelines §4.1.2）：左欄以倒數收尾、右欄以艦數開頭，要欄距＋分隔線。
        expect(css).toMatch(/\.upkeep-row\{[^}]*column-gap:13\.2px/);
        expect(css).toMatch(/\.upkeep-row>:last-child\{padding-left:13\.2px;border-left:1px solid var\(--line\)/);
        expect(css).toMatch(/\.upkeep-cell\.accel \.time\{color:var\(--sparkle\)\}/);
    });

    it('並排成欄的清單遵守欄界：欄距明顯大於欄內間距', () => {
        expect(css).toMatch(/\.ledger-item-grid\{[^}]*gap:1px 13\.2px/);
        expect(css).toMatch(/\.exped-check-group\s*\{[^}]*column-gap:\s*15\.4px/);
        const guide = readFileSync(new URL('../docs/design-guidelines.md', import.meta.url), 'utf8');
        expect(guide).toContain('### 4.1.2 多欄資訊的欄界（硬約束）');
    });

    it('任務用原生 details 展開完整敘述，保留展開和捲動位置', () => {
        expect(general).toContain('<details class="ledger-quest');
        expect(general).toContain("detail: `${reusedNote}${detail ? detailHtml(detail) : esc(t('quest.noDetail'))}${rewardHtml}`");
        // 營運重用編號的新任務（標題與目錄不同）不套用舊譯文與舊獎勵。
        expect(general).toContain("questCatalogIdentity(q.no, q.name) === 'mismatch'");
        expect(general).not.toContain('description-label');
        // 展開後「說明／原文／進度」三選一，同時只顯示一個分頁；日文介面沒有原文分頁，
        // 只剩一個分頁時不顯示切換鈕。選中的分頁跨重繪保留。
        expect(general).toContain('localizedQuestDetail(q.no, questLocale, q.detail)');
        expect(general).toContain("questLocale !== 'ja' && !reused && (q.name || q.detail) ? ['original' as const] : []");
        // 說明與原文的獎勵共用同一個元件（原文以日文輸出），排版一致。
        expect(general).toContain('localizedQuestRewardHtml(q.no, questLocale)');
        expect(general).toContain("localizedQuestRewardHtml(q.no, 'ja')");
        // 編成條件在進度分頁以短標籤呈現，完整條件放在提示。
        expect(general).toContain('class="ledger-quest-cond"');
        expect(general).toContain('questConditionShort(check)');
        expect(general).toContain('const seg = panes.length > 1');
        expect(general).toContain('questPanes.get(q.no)');
        expect(general).toContain('data-quest-pane-body="${pane}"');
        expect(general).toContain('openQuests.has(q.no)');
        expect(general).toContain('const scrollTop = questsEl.scrollTop');
        expect(general).toContain('questsEl.scrollTop = scrollTop');
    });

    it('正式任務清單與預覽共用單欄容器，不套用舊版雙欄規則', () => {
        const questRule = css.match(/#quests\s*\{([^}]*)\}/)?.[1] ?? '';
        const preview = readFileSync(new URL('../tools/preview/panel-general-ledger.ts', import.meta.url), 'utf8');
        expect(questRule).not.toMatch(/display:\s*grid/);
        expect(questRule).not.toMatch(/grid-template-columns/);
        expect(css).toMatch(/\.ledger-quest-list\s*\{[^}]*display:block[^}]*overflow-y:auto/);
        expect(preview).toContain('<div class="ledger-quest-list" id="quests">');
    });

    it('八項收攏任務在 297px 面板內全數可見，展開後才在任務清單內捲動', () => {
        expect(css).toMatch(/\.ledger-quest summary\s*\{[^}]*min-height:26\.4px[^}]*padding:3\.3px 4\.4px/);
        expect(css).toMatch(/\.ledger-quest-list\s*\{[^}]*overflow-y:auto/);
        const questListHeight = 270 - 12 - 27 - 6 - 21;
        expect(8 * 25).toBeLessThanOrEqual(questListHeight);
    });

    it('四個入渠與建造船塢在 297px 面板內可一次看完', () => {
        expect(css).toMatch(/\.ledger-op\s*\{[^}]*min-height:27\.5px/);
        expect(css).toMatch(/\.ledger-group-list\s*\{[^}]*overflow-y:auto/);
        const operationListHeight = 270 - 12 - 27 - 6 - 48 - 34 - 14 - 20;
        expect(4 * 25).toBeLessThanOrEqual(operationListHeight);
    });

    it('繁中、日文、英文名稱連結同一筆資料並搜尋兩欄', () => {
        const report = itemCatalog.find(item => item.names['zh-TW'] === '戰鬥詳報');
        expect(report?.inventory).toBe('expansion');
        expect(report?.id).toBe(78);
        expect(report?.countSource).toEqual({ kind: 'useitem', id: 78 });
        expect(report?.names.ja).toBe('戦闘詳報');
        expect(report?.names.en).toBe('Action Report');
        for (const term of ['戰鬥詳報', '戦闘詳報', 'action report']) expect(itemMatches(report!, term)).toBe(true);
        expect(itemMatches(report!, '家具箱')).toBe(false);
        expect(general).toContain("const matches = allItems.filter(item => itemMatches(item, term))");
        expect(general).toContain("const tabs = [...inventoryNav.querySelectorAll<HTMLButtonElement>('[data-inventory]')]");
        expect(general).toContain('tabs[(currentIndex + delta + tabs.length) % tabs.length]');
        expect(general).toContain("const inventoryKeys: ItemInventory[] = ['standard', 'expansion']");
        expect(general).toContain("inventoryKeys.push('other')");
    });

    it('道具持有量依來源資料呈現，缺資料顯示 —，不以範例數量充當持有量', () => {
        expect(general).toContain('state.useItemCount(source.id)');
        expect(general).toContain('state.payItemCount(source.id)');
        expect(general).toContain('state.materialCount(source.apiId)');
        expect(general).toContain('state.slotItemCountByJapaneseName(source.nameJa)');
        expect(general).toContain("item.count === null ? '—' : item.count.toLocaleString()");
        expect(general).toContain('最近取得的遊戲資料');
        expect(general).not.toContain('count: 153');
    });

    it('搜尋列平時收起，由分頁列右端的按鈕展開，收起時清空條件', () => {
        expect(panelHtml).toMatch(/<div class="ledger-item-bar"><div class="ledger-item-switch" id="inventory-nav"[^>]*><\/div><button type="button" class="ledger-item-search-toggle" id="item-search-toggle" aria-expanded="false" aria-controls="item-search-row">/);
        expect(panelHtml).toContain('<div class="ledger-item-tools" id="item-search-row" hidden>');
        expect(panelHtml).not.toContain('item-search-label');
        expect(css).toMatch(/\.ledger-item-layout\{display:flex;flex-direction:column/);
        expect(css).toMatch(/\.ledger-item-bar\{[^}]*height:30\.8px/);
        expect(css).toContain('.ledger-item-tools[hidden]');
        expect(general).toContain("if (!open && search.value) search.value = ''");
        expect(general).toContain("if (event.key !== 'Escape') return;");
        expect(general).toContain("searchToggle.setAttribute('aria-expanded', String(!searchRow.hidden))");
        expect(general).not.toContain('ledger-item-notice');
    });

    it('釘選道具排在所屬道具欄最前面，釘選鈕只在展開內容', () => {
        expect(general).toContain('sortPinnedFirst(matches.filter(item => item.inventory === inventory), itemIdentity, pins)');
        expect(general).toMatch(/<div class="item-detail">[^`]*<button type="button" class="item-pin" data-pin-key=/);
        const itemSummary = general.match(/<details class="ledger-item-row[\s\S]*?<\/summary>/)?.[0] ?? '';
        expect(itemSummary).toContain('<span class="count"');
        expect(itemSummary).not.toContain('item-pin');
        // 展開狀態由原生 <details> 保留，不列入簽章，展開一列不會讓下一筆封包整份重建。
        expect(general).toContain('item.names[getLang()]]), pins]);');
        expect(general).not.toContain('[...openItems].sort()');
        expect(css).toMatch(/\.ledger-item-row \.item-pin\{[^}]*grid-column:1\/-1[^}]*justify-self:end/);
    });
});
