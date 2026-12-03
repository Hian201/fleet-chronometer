import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { patchSortieInPlace } from '../entrypoints/panel/sortie-patch';
import { sortieFriendlyHoverHtml, sortieLbasHoverHtml, sortieSupportHoverHtml } from '../entrypoints/panel/sortie-tactical-hover';
import { setLang } from '../utils/ui-i18n';

function normalizeHtml(html: string): string {
    return html.replace(/>\s+</g, '><').trim();
}

function buildSortieHtml(opts: {
    gaugeText: string;
    rank: string;
    enemyHpPct: number;
    dropText: string;
    lbasOpen?: boolean;
    supportNightWave?: boolean;
    friendlyArrived?: boolean;
    extraSideBanner?: string;
    extraRowChild?: string;
}): string {
    const lbasHtml = sortieLbasHoverHtml(
        {
            sent: 36, lost: 4, damage: 180,
            waves: [{ baseId: 1, sent: 36, lost: 4, enemyPlanes: 40, enemyLost: 12, damage: 180, seiku: 2 }],
            targets: { main: [{ damage: 180, crit: true, sunk: false }], escort: [] },
        },
        { main: [{ name: '敵旗艦', damage: 180, crit: true, sunk: false }], escort: [] },
    );
    const supportWaves = opts.supportNightWave
        ? [
            {
                phase: 'day' as const, kind: 'shelling' as const, deckId: 3, damage: 7,
                shipNames: ['金剛', '比叡'],
                enemies: { main: [{ name: '敵旗艦', damage: 7, crit: false, sunk: false }], escort: [] },
            },
            {
                phase: 'night' as const, kind: 'shelling' as const, deckId: 4, damage: 9,
                shipNames: ['大和', '武藏'],
                enemies: { main: [{ name: '敵旗艦', damage: 9, crit: true, sunk: false }], escort: [] },
            },
        ]
        : [
            {
                phase: 'day' as const, kind: 'shelling' as const, deckId: 3, damage: 7,
                shipNames: ['金剛', '比叡'],
                enemies: { main: [{ name: '敵旗艦', damage: 7, crit: false, sunk: false }], escort: [] },
            },
        ];
    const supportTotal = supportWaves.reduce((n, w) => n + w.damage, 0);
    const supportHtml = sortieSupportHoverHtml(
        {
            kind: 'shelling', deckId: 3, damage: supportTotal, shipIds: [1, 2],
            targets: { main: [{ damage: supportTotal, crit: !!opts.supportNightWave, sunk: false }], escort: [] },
            waves: supportWaves.map(w => ({
                phase: w.phase, kind: w.kind, deckId: w.deckId, damage: w.damage, shipIds: [1, 2],
                targets: { main: [{ damage: w.damage, crit: w.phase === 'night', sunk: false }], escort: [] },
            })),
        },
        ['金剛', '比叡'],
        { main: [{ name: '敵旗艦', damage: supportTotal, crit: !!opts.supportNightWave, sunk: false }], escort: [] },
        supportWaves,
    );
    const friendlyHtml = opts.friendlyArrived
        ? `<span class="s-friendly-fleet on">
            <button type="button" class="s-tac-btn" data-tac-toggle="friendly" aria-expanded="false" aria-controls="s-tac-card-friendly" aria-label="友軍艦隊：時雨">
              <img src="friendly.png" alt="" aria-hidden="true" />
            </button>
            <div id="s-tac-card-friendly" class="s-friendly-hover s-tac-card" role="region" aria-label="友軍艦隊">${sortieFriendlyHoverHtml(
                {
                    ships: [{ mst: 145, damage: 220, crit: true }],
                    damage: 220, starShell: true, targetFleet: 'main',
                    targets: { main: [{ damage: 220, crit: true, sunk: true }], escort: [] },
                },
                [{ name: '時雨', damage: 220, crit: true }],
                [{ name: '敵旗艦', damage: 220, crit: true, sunk: true }],
            )}</div>
          </span>`
        : `<span class="s-friendly-fleet off" tabindex="0" role="img" aria-label="無友軍艦隊" title="無友軍艦隊"><img src="friendly.png" alt="" aria-hidden="true" /></span>`;
    return `<div class="sortie-container">
      <div class="s-header"><div class="s-map-id">E-5</div><div class="s-gauge">${opts.gaugeText}</div></div>
      <div class="s-battle-row">
        <div class="s-efleet-heads single"><div class="s-ecol-h">主隊</div></div>
        <div class="s-efleet-body single"><div class="s-ecol-body"><div class="s-echip"><span class="s-echip-name">敵旗艦</span><span class="s-echip-hp"><i style="width:${opts.enemyHpPct}%"></i></span></div></div></div>
        <div class="s-eside">
          <div class="s-priority-row"><div class="s-priority-item good"><span>航空戰</span><b>優勢</b></div></div>
          <div class="s-rank-row"><div class="s-rank-result"><span class="s-rank-grade">${opts.rank}</span></div></div>
          <div class="s-air-wrap"><div class="s-air-loss-grid">24</div></div>
          <div class="s-night-effects" aria-label="夜戰裝備">
            <div class="s-night-equipment-list">
              <span class="s-night-effect searchlight ${opts.friendlyArrived ? 'on' : 'unknown'}">探</span>
              <span class="s-night-effect night-contact ${opts.friendlyArrived ? 'on' : 'unknown'}">夜偵</span>
              <span class="s-night-effect star-shell ${opts.friendlyArrived ? 'off' : 'unknown'}">照</span>
              ${friendlyHtml}
            </div>
            <span class="s-night-entry-group ${opts.friendlyArrived ? 'active' : 'estimated'}">夜戰</span>
          </div>
          ${opts.extraSideBanner ?? ''}
        </div>
        ${opts.extraRowChild ?? ''}
      </div>
      <div class="s-action-rail with-system">
        <div class="s-system-rail">
          <div class="s-system-signal support on">
            <button type="button" class="s-tac-btn" data-tac-toggle="support" aria-expanded="false" aria-controls="s-tac-card-support" aria-label="支援 ${supportTotal}">砲擊支援</button>
            <div id="s-tac-card-support" class="s-system-hover s-tac-card" role="region" aria-label="支援艦隊">${supportHtml}</div>
          </div>
          <div class="s-system-signal lbas on${opts.lbasOpen ? ' tac-open' : ''}">
            <button type="button" class="s-tac-btn" data-tac-toggle="lbas" aria-expanded="${!!opts.lbasOpen}" aria-controls="s-tac-card-lbas" aria-label="陸航 180">陸航抵達</button>
            <div id="s-tac-card-lbas" class="s-system-hover s-tac-card" role="region" aria-label="基地航空隊">${lbasHtml}</div>
          </div>
          <div class="s-system-signal search on">索敵</div>
          <div class="s-system-signal contact off">—</div>
          <div class="s-system-signal aaci off">對空 CI</div>
        </div>
        <div class="s-drop-slot">${opts.dropText}</div>
      </div>
    </div>`;
}

describe('patchSortieInPlace：同場交戰原地修補', () => {
    it('晝戰 → 夜戰 → 結算三次修補結果與整塊重建一致，且保留既有的戰術卡 DOM 節點與狀態', () => {
        setLang('zh-TW');
        const { document } = parseHTML('<div id="patched"></div><div id="fresh"></div>');
        const patched = document.getElementById('patched') as unknown as HTMLElement;
        const fresh = document.getElementById('fresh') as unknown as HTMLElement;

        const dayHtml = buildSortieHtml({ gaugeText: '1200/4800', rank: 'B', enemyHpPct: 60, dropText: '無掉落', lbasOpen: true });
        const nightHtml = buildSortieHtml({
            gaugeText: '1200/4800', rank: 'A', enemyHpPct: 15, dropText: '無掉落',
            lbasOpen: true, supportNightWave: true, friendlyArrived: true,
        });
        const resultHtml = buildSortieHtml({
            gaugeText: '600/4800', rank: 'S', enemyHpPct: 0, dropText: '大和',
            lbasOpen: true, supportNightWave: true, friendlyArrived: true,
        });

        patched.innerHTML = dayHtml;
        const lbasHost = patched.querySelector('.s-system-signal.lbas');
        const lbasBtn = patched.querySelector('[data-tac-toggle="lbas"]');
        const lbasBody = patched.querySelector('#s-tac-card-lbas > .s-tac-body');
        const supportHost = patched.querySelector('.s-system-signal.support');
        const supportClose = patched.querySelector('#s-tac-card-support [data-tac-close]');
        const supportBody = patched.querySelector('#s-tac-card-support > .s-tac-body');

        // 晝戰 → 夜戰：新增夜間支援波次與友軍卡，既有的陸航／支援節點不被替換。
        expect(patchSortieInPlace(patched, nightHtml)).toBe(true);
        fresh.innerHTML = nightHtml;
        expect(normalizeHtml(patched.innerHTML)).toBe(normalizeHtml(fresh.innerHTML));
        expect(patched.querySelector('.s-system-signal.lbas')).toBe(lbasHost);
        expect(patched.querySelector('[data-tac-toggle="lbas"]')).toBe(lbasBtn);
        expect(patched.querySelector('#s-tac-card-lbas > .s-tac-body')).toBe(lbasBody);
        expect(patched.querySelector('.s-system-signal.support')).toBe(supportHost);
        expect(patched.querySelector('#s-tac-card-support [data-tac-close]')).toBe(supportClose);
        expect(patched.querySelector('#s-tac-card-support > .s-tac-body')).toBe(supportBody);

        // 夜戰出現的友軍卡在進入結算時也應原地保留，同時更新血條、量表、評價與掉落。
        const friendlyHost = patched.querySelector('.s-friendly-fleet');
        expect(patchSortieInPlace(patched, resultHtml)).toBe(true);
        fresh.innerHTML = resultHtml;
        expect(normalizeHtml(patched.innerHTML)).toBe(normalizeHtml(fresh.innerHTML));
        expect(patched.querySelector('.s-system-signal.lbas')).toBe(lbasHost);
        expect(patched.querySelector('.s-system-signal.support')).toBe(supportHost);
        expect(patched.querySelector('.s-friendly-fleet')).toBe(friendlyHost);
    });

    it('在 .s-eside 或 .s-battle-row 新增未列舉的子元素時，自動更新或安全退回重建，絕不靜默漏更', () => {
        setLang('zh-TW');
        const { document } = parseHTML('<div id="patched"></div><div id="fresh"></div>');
        const patched = document.getElementById('patched') as unknown as HTMLElement;
        const fresh = document.getElementById('fresh') as unknown as HTMLElement;

        // 情境 1：.s-eside 與 .s-battle-row 帶有新區塊，更新時自動替換內容且不重寫無關的戰術卡。
        const v1 = buildSortieHtml({
            gaugeText: '1200/4800', rank: 'B', enemyHpPct: 60, dropText: '無掉落',
            friendlyArrived: true,
            extraSideBanner: '<div class="s-future-side">v1</div>',
            extraRowChild: '<div class="s-future-row">r1</div>',
        });
        const v2 = buildSortieHtml({
            gaugeText: '1200/4800', rank: 'A', enemyHpPct: 10, dropText: '大和',
            friendlyArrived: true,
            extraSideBanner: '<div class="s-future-side">v2</div>',
            extraRowChild: '<div class="s-future-row">r2</div>',
        });
        patched.innerHTML = v1;
        const lbasHost = patched.querySelector('.s-system-signal.lbas');
        const friendlyHost = patched.querySelector('.s-friendly-fleet');
        expect(patchSortieInPlace(patched, v2)).toBe(true);
        fresh.innerHTML = v2;
        expect(normalizeHtml(patched.innerHTML)).toBe(normalizeHtml(fresh.innerHTML));
        expect(patched.querySelector('.s-system-signal.lbas')).toBe(lbasHost);
        expect(patched.querySelector('.s-friendly-fleet')).toBe(friendlyHost);

        // 情境 2：含戰術卡的祖先（.s-eside 內已有友軍卡）突然多出新子節點 → 回傳 false 交給呼叫端整塊重建。
        const v3 = buildSortieHtml({
            gaugeText: '1200/4800', rank: 'S', enemyHpPct: 0, dropText: '大和',
            friendlyArrived: true,
            extraSideBanner: '<div class="s-future-side">v3</div><div class="s-future-extra">new</div>',
            extraRowChild: '<div class="s-future-row">r3</div>',
        });
        expect(patchSortieInPlace(patched, v3)).toBe(false);
    });
});
