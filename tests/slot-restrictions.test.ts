// 單格裝備限制資料與面板 hover 說明測試。
import { describe, expect, it } from 'vitest';
import { slotRestrictionOf } from '../utils/slot-restrictions';
import { blankChip, gearChip, slotRestrictionTitle } from '../entrypoints/panel/gear-chips';
import { setLang } from '../utils/ui-i18n';
import type { GearView } from '../utils/state';

const sampleGear: GearView = {
    mst: 28, name: '22号対水上電探', short: '電探', cat: 'radar', type: 12, asw: 0, icon: 11, level: 4, alv: 0,
};

describe('slotRestrictionOf', () => {
    it('涵蓋 2026-12-18 實裝的 4 艘新改裝艦', () => {
        expect(slotRestrictionOf(754, 2)).toEqual({ kind: 'allowOnly', tags: ['seaplaneRecon', 'smallSonar', 'engine', 'antiGround', 'subRadar'] });
        expect(slotRestrictionOf(755, 3)).toEqual({ kind: 'deny', tags: ['mainGun', 'torpedo'] });
        expect(slotRestrictionOf(756, 3)).toEqual({ kind: 'deny', tags: ['mainGun', 'torpedo', 'landingCraft'] });
        expect(slotRestrictionOf(757, 3)).toEqual({ kind: 'allowOnly', tags: ['aaGun', 'ration'] });
    });

    it('涵蓋 2026-11-24 實裝的 4 艘偵改裝艦', () => {
        expect(slotRestrictionOf(750, 3)).toEqual({ kind: 'deny', tags: ['mainGun', 'torpedo', 'largeRadar', 'midgetSub', 'landingCraft'] });
        expect(slotRestrictionOf(751, 3)).toEqual({ kind: 'deny', tags: ['mainGun', 'torpedo', 'largeRadar', 'midgetSub', 'landingCraft'] });
        expect(slotRestrictionOf(752, 3)).toEqual({ kind: 'deny', tags: ['mainGun', 'torpedo', 'landingCraft'] });
        expect(slotRestrictionOf(753, 3)).toEqual({ kind: 'deny', tags: ['mainGun', 'seaplaneRecon', 'seaplaneBomber', 'seaplaneFighter', 'largeRadar', 'midgetSub', 'landingCraft', 'amphibiousTank'] });
        expect(slotRestrictionOf(753, 4)).toEqual(slotRestrictionOf(753, 3));
    });

    it('涵蓋既有特殊槽位限制艦，無限制槽位回傳 null', () => {
        expect(slotRestrictionOf(553, 2)).toEqual({ kind: 'deny', tags: ['mainGun'] });
        expect(slotRestrictionOf(622, 4)).toEqual({ kind: 'allowOnly', tags: ['smallRadar', 'aaGun', 'ration'] });
        expect(slotRestrictionOf(623, 4)).toEqual({ kind: 'allowOnly', tags: ['smallRadar', 'aaGun', 'ration'] });
        expect(slotRestrictionOf(624, 4)).toEqual({ kind: 'allowOnly', tags: ['smallRadar', 'aaGun', 'ration'] });
        expect(slotRestrictionOf(623, 3)).toEqual({ kind: 'deny', tags: ['mainGun', 'torpedo', 'midgetSub'] });
        expect(slotRestrictionOf(662, 3)).toEqual({ kind: 'deny', tags: ['torpedo'] });
        expect(slotRestrictionOf(663, 3)).toEqual({ kind: 'deny', tags: ['torpedo'] });
        expect(slotRestrictionOf(668, 3)).toEqual({ kind: 'deny', tags: ['torpedo'] });
        expect(slotRestrictionOf(978, 2)).toEqual({ kind: 'deny', tags: ['medMainGun'] });
        expect(slotRestrictionOf(755, 0)).toBeNull();
        expect(slotRestrictionOf(1, 0)).toBeNull();
    });
});

describe('slotRestrictionTitle 與 chip hover', () => {
    it('三語都能正確輸出限制文案，且 gearChip／blankChip 正確寫入 title', () => {
        setLang('zh-TW');
        const zh = slotRestrictionTitle(755, 3);
        expect(zh).toBe('此格不可裝備：主砲、魚雷');
        expect(gearChip(sampleGear, false, zh)).toContain('title="22号対水上電探 ★4\n此格不可裝備：主砲、魚雷"');
        expect(blankChip('chip-empty', false, undefined, zh)).toContain('title="此格不可裝備：主砲、魚雷"');
        expect(blankChip('chip-empty', false, undefined, '')).not.toContain('title=');

        setLang('ja');
        expect(slotRestrictionTitle(757, 3)).toBe('このスロットは限定：機銃・戦闘糧食');

        setLang('en');
        expect(slotRestrictionTitle(756, 3)).toBe('Cannot equip in this slot: main guns, torpedoes, landing craft');
    });
});
