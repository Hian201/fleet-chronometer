// 產生 AMO 審查員用的範例備份：不登入遊戲也能看情報總括與測試外部工具按鈕。
//
//   npx vite-node --config vitest.config.ts tools/amo-demo/generate.ts
//   → amo/demo-backup.json（隨原始碼包送審；備份格式升版後重跑）
//
// 資料只取自 samples/ 的去識別樣本，並換掉提督名與編號、清掉母港紀錄（內含演習對手名）。
// 時間固定，重跑結果不變。不得改用任何真實備份當來源。
import 'fake-indexeddb/auto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { buildFullEnvelope, parseBackupJson, restoreBackup } from '../../utils/backup';
import { KcDb } from '../../utils/db';
import { importSortie, parseSortieImport } from '../../utils/sortie-import';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (rel: string) => JSON.parse(readFileSync(resolve(root, rel), 'utf8'));
const NAME = 'Demo Admiral';
const TS = Date.UTC(2026, 11, 28, 3);
const SHIPS = 80;

const { _note, ...master } = readJson('samples/start2-master.json');
const port = JSON.parse(JSON.stringify(readJson('samples/slot_to_port.json').api_data,
    (key, value) => key === 'api_member_id' ? 1 : value));
port.api_log = [];
port.api_basic.api_nickname = NAME;
port.api_deck_port.forEach((deck: any, i: number) => { deck.api_name = `Fleet ${i + 1}`; deck.api_name_id = ''; });

// 編隊內的艦全留，其餘補到 SHIPS 艘；樣本全艦未裝備，替編隊的艦補上基本裝備。
const inFleet = new Set<number>(port.api_deck_port.flatMap((deck: any) => deck.api_ship).filter((id: number) => id > 0));
port.api_ship = [
    ...port.api_ship.filter((ship: any) => inFleet.has(ship.api_id)),
    ...port.api_ship.filter((ship: any) => !inFleet.has(ship.api_id)),
].slice(0, Math.max(SHIPS, inFleet.size));
const GEAR = [2, 15, 25]; // 12.7cm連装砲、61cm四連装(酸素)魚雷、零式水上偵察機
const gears: { api_id: number; api_slotitem_id: number; api_locked: number; api_level: number }[] = [];
for (const ship of port.api_ship.filter((item: any) => inFleet.has(item.api_id))) {
    ship.api_slot = ship.api_slot.map((_: number, slot: number) => {
        if (slot >= Math.min(ship.api_slotnum, GEAR.length)) return -1;
        gears.push({ api_id: gears.length + 1, api_slotitem_id: GEAR[slot], api_locked: 1, api_level: 0 });
        return gears.length;
    });
}

const database = new KcDb('amo-demo');
await database.snapshot.bulkPut([
    { path: 'api_start2/getData', ts: TS, api: master },
    { path: 'api_get_member/require_info', ts: TS + 1, api: { api_slot_item: gears, api_useitem: [] } },
    { path: 'api_port/port', ts: TS + 2, api: port },
]);
for (const [index, file] of ['61-3', '61-4', '61-5-jibun-rengou-node52'].entries()) {
    await importSortie(database, parseSortieImport({ ...readJson(`samples/${file}.json`), id: index + 1, hq: NAME }));
}

const json = JSON.stringify({ ...await buildFullEnvelope(database), exportedAt: TS });
const leaked = ['8036014', '99999999', 'テスト提督', 'キドニー', 'api_token'].filter(text => json.includes(text));
if (leaked.length) throw new Error(`範例備份仍含識別資料：${leaked.join('、')}`);

// 用正式的還原流程驗一次，確定審查員匯得進去。
const restored = new KcDb('amo-demo-restore');
await restoreBackup(restored, parseBackupJson(json));
const counts = { ships: port.api_ship.length, sorties: await restored.sorties.count(), replays: await restored.replays.count() };
if (counts.replays !== 3) throw new Error(`重播筆數不符：${counts.replays}`);

mkdirSync(resolve(root, 'amo'), { recursive: true });
writeFileSync(resolve(root, 'amo/demo-backup.json'), json);
console.log(`amo/demo-backup.json ${(json.length / 1e6).toFixed(2)} MB`, counts);
process.exit(0);
