#!/usr/bin/env python3
"""常規導航的節點資料：抓 wikiwiki 各海域頁，產生 utils/route-nodes-data.ts。

wikiwiki.jp/kancolle/<大區>/<海域> 取下列事實資料（不取艦名以外的文案，見 THIRD-PARTY-NOTICES.md）：
- 「敵編成」表：每個節點各編成（パターン）的敵制空値、EXP、基地航空隊半徑（有該欄的圖）、「出現場所」
  欄裡的戰鬥種類（夜戦、対潜戦、空襲戦等），以及「出現艦船」出現過哪幾種深海棲艦（不分 elite／flagship 與
  (A)(B) 等變體，同名歸為一種，換成 start2 同名深海艦中最小的 id）。
- 「ドロップ」表：只取紅字（入手機会の比較的少ない艦）與藍字（期間限定ドロップ艦），換成 start2 的艦船 id。
- 海域概要的「主な出現アイテム」。

制空門檻規則（wikiwiki「航空戦」）：己方制空值 ≥ 敵 ×3 為制空権確保、≥ 敵 ×1.5 為航空優勢。表上的優勢／確保欄
就是這兩條線；產生時逐格核對，表上數值與公式不符的列照表收錄並列出來，請人工確認。

沒有收的欄位與理由：各編成的艦數、順序與陣形（面板的節點遭遇預覽用自己的出擊紀錄；wiki 的艦名帶 (A)(B) 等
變體標記，對不到唯一的深海艦 id，所以只收「這一點會出現哪幾種」）、戰力ゲージ與基地航空隊數（封包就有）、作戦内容／備考／攻略文（文案）、BGM、任務列表
（任務導覽另有資料）。

── 抓取負擔 ────────────────────────────────────────────────────────
頁面存進 tools/route-nodes/.cache/（不進 git），已有快取就不重抓；`--refresh` 才重抓。
每個請求之間至少間隔 REQUEST_GAP 秒（2 秒間隔連抓五頁就會收到 429），37 頁約 10 分鐘；
收到 429 立刻停止，已抓的頁面留在快取，稍後再跑會從斷點接續。

用法：
    python3 tools/route-nodes/generate.py [--refresh] [--offline]
"""
from __future__ import annotations

import html
import json
import math
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
CACHE = pathlib.Path(__file__).resolve().parent / '.cache'
OUT = ROOT / 'utils' / 'route-nodes-data.ts'
START2 = ROOT / 'samples' / 'start2-master.json'
USER_AGENT = 'Mozilla/5.0 (compatible; route-nodes-generator; manual run, cached, >=15s between requests)'
REQUEST_GAP = 15.0
AREAS = {1: '鎮守府海域', 2: '南西諸島海域', 3: '北方海域', 4: '西方海域', 5: '南方海域', 6: '中部海域', 7: '南西海域'}
MAPS = [f'{w}-{n}' for w, count in ((1, 6), (2, 5), (3, 5), (4, 5), (5, 6), (6, 5), (7, 5)) for n in range(1, count + 1)]

_last = 0.0


def fetch(map_key: str, refresh: bool, offline: bool) -> str:
    global _last
    path = CACHE / f'{map_key}.html'
    if path.exists() and not refresh:
        return path.read_text(encoding='utf-8')
    if offline:
        sys.exit(f'找不到快取：{path}')
    wait = REQUEST_GAP - (time.monotonic() - _last)
    if wait > 0:
        time.sleep(wait)
    _last = time.monotonic()
    area = AREAS[int(map_key.split('-')[0])]
    url = 'https://wikiwiki.jp/kancolle/' + urllib.parse.quote(f'{area}/{map_key}')
    request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            text = response.read().decode('utf-8')
    except urllib.error.HTTPError as error:
        sys.exit(f'{map_key}：HTTP {error.code}，停止抓取（已抓的頁面在快取中，稍後再跑會接續）')
    if 'ページが存在しません' in text[:3000]:
        sys.exit(f'{map_key}：wiki 頁面不存在（{url}）')
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding='utf-8')
    return text


def cell_text(raw: str) -> str:
    raw = re.sub(r'<br ?/?>', ' ', raw)
    # 腳註（*1）是 <a class="tooltip"> 內的上標，不屬於數值
    raw = re.sub(r'<a [^>]*class="[^"]*tooltip[^"]*"[^>]*>.*?</a>', '', raw, flags=re.S)
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', raw))).strip()


def parse_table(table: str) -> list[list[str]]:
    """展開 rowspan／colspan，回傳每列完整的格子文字。"""
    grid: list[list[str]] = []
    pending: dict[int, tuple[str, int]] = {}  # 欄 → (文字, 還要往下佔幾列)
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', table, re.S):
        row: list[str] = []
        cells = re.findall(r'<t[dh]([^>]*)>(.*?)</t[dh]>', tr, re.S)
        ci = 0
        col = 0

        def fill_pending() -> None:
            nonlocal col
            while col in pending:
                text, left = pending[col]
                row.append(text)
                if left <= 1:
                    del pending[col]
                else:
                    pending[col] = (text, left - 1)
                col += 1

        fill_pending()
        while ci < len(cells):
            attr, raw = cells[ci]
            ci += 1
            text = cell_text(raw)
            rs = int(m.group(1)) if (m := re.search(r'rowspan="(\d+)"', attr)) else 1
            cs = int(m.group(1)) if (m := re.search(r'colspan="(\d+)"', attr)) else 1
            for _ in range(cs):
                row.append(text)
                if rs > 1:
                    pending[col] = (text, rs - 1)
                col += 1
            fill_pending()
        grid.append(row)
    return grid


NODE_RE = re.compile(r'^([A-Z][0-9]?)\s*[：:]')

# 「出現場所」欄的戰鬥種類用詞 → 資料鍵（只收這些完全相符的詞；艦隊名稱不收）
KINDS = {
    '夜戦': 'night', '対潜戦': 'sub', '空襲戦': 'raid', '航空戦': 'aerial', 'うずしお': 'whirlpool',
    'アイテム獲得': 'item', '資源獲得': 'item', '戦闘なし': 'none', '戦闘なし(港マス)': 'none',
    '航空偵察': 'recon', '揚陸地点': 'landing',
}
KIND_ORDER = ['night', 'sub', 'raid', 'aerial', 'recon', 'landing', 'whirlpool', 'item', 'none']
# 「主な出現アイテム」用詞 → 資料鍵（mat.* 介面字串沿用；家具箱另有字串）
ITEMS = [('燃料', 'fuel'), ('弾薬', 'ammo'), ('鋼材', 'steel'), ('ボーキサイト', 'bauxite'), ('高速建造材', 'torch'),
         ('高速修復材', 'drum'), ('開発資材', 'devmat'), ('家具箱', 'furniture')]


def parse_int(text: str) -> int | None:
    m = re.match(r'^\s*(\d+)', text.replace(',', ''))
    return int(m.group(1)) if m else None


def tables(page: str, marker: str):
    """含 marker 的每個表格（同一表只回傳一次）。"""
    seen: set[int] = set()
    for m in re.finditer(re.escape(marker), page):
        start = page.rfind('<table', 0, m.start())
        end = page.find('</table>', m.start())
        if start < 0 or end < 0 or start in seen:
            continue
        seen.add(start)
        yield page[start:end]


# 「出現艦船」欄裡看起來是深海棲艦名稱、卻對不到 start2 時要回報（其餘是備註文字，例如「敵影を見ず。」）
ENEMY_LIKE = re.compile(r'[級姫鬼群塞]')


def enemy_id(word: str, enemies: dict[str, int]) -> int | None:
    """「出現艦船」的一個艦名 → 同名深海艦的最小 id。去掉 (A)(艦載機白) 等括號、「」台詞、空白與 elite／flagship；
    整格對不到時再逐個空白分隔的詞試（「離島基地 離島棲姫」）。"""
    word = re.sub(r'[\(（][^)）]*[\)）]|「[^」]*」', ' ', word)
    for cand in [word, *word.split()]:
        base = re.sub(r'(elite|flagship)$', '', re.sub(r'\s+', '', cand))
        if base in enemies:
            return enemies[base]
    return None


def extract_enemy(map_key: str, page: str, nodes: dict, enemies: dict[str, int], problems: list[str]) -> None:
    """敵編成表：敵制空值、EXP、半徑、戰鬥種類、出現的深海棲艦。"""
    for table in tables(page, '敵制空値'):
        grid = parse_table(table)
        if not grid:
            continue
        head = grid[0]
        try:
            ci_air, ci_yu, ci_ka = head.index('敵制空値'), head.index('優勢'), head.index('確保')
            ci_node = head.index('出現場所')
        except ValueError:
            # 基地空襲表（沒有出現場所）與內文提到「敵制空値」的其他表不屬於節點敵編成
            continue
        ci_exp = head.index('EXP') if 'EXP' in head else None
        ci_ships = head.index('出現艦船') if '出現艦船' in head else None
        ci_rad = head.index('半径') if '半径' in head else None
        for row in grid[1:]:
            if len(row) <= max(ci_air, ci_yu, ci_ka, ci_node):
                continue
            nm = NODE_RE.match(row[ci_node])
            if not nm:
                continue
            info = nodes.setdefault(nm.group(1), {})
            for word in row[ci_node][nm.end():].split():
                if word in KINDS:
                    info.setdefault('kinds', set()).add(KINDS[word])
            air = parse_int(row[ci_air])
            if air is not None and air > 0:
                yu, ka = parse_int(row[ci_yu]), parse_int(row[ci_ka])
                if yu != math.ceil(air * 1.5) or ka != air * 3:
                    problems.append(f'{map_key} {nm.group(1)}：敵 {air} 優勢 {yu} 確保 {ka} 與公式不符')
                info.setdefault('air', set()).add(air)
            if ci_exp is not None and len(row) > ci_exp and re.fullmatch(r'\d+', row[ci_exp]):
                info.setdefault('exp', set()).add(int(row[ci_exp]))
            if ci_rad is not None and len(row) > ci_rad and (r := parse_int(row[ci_rad])):
                info['radius'] = max(info.get('radius', 0), r)
            if ci_ships is not None and len(row) > ci_ships:
                for word in re.split(r'\s*[、,]\s*', row[ci_ships]):
                    if (eid := enemy_id(word, enemies)) is not None:
                        info.setdefault('enemies', set()).add(eid)
                    elif ENEMY_LIKE.search(word):
                        problems.append(f'{map_key} {nm.group(1)}：對不到深海艦「{word}」')


def enemy_names() -> dict[str, int]:
    """深海棲艦日文名 → 同名中最小的艦船 id（elite／flagship 與各變體同名）。"""
    out: dict[str, int] = {}
    for ship in json.loads(START2.read_text(encoding='utf-8'))['api_mst_ship']:
        if ship['api_id'] >= 1500:
            out[ship['api_name']] = min(out.get(ship['api_name'], ship['api_id']), ship['api_id'])
    return out


def ship_names() -> dict[str, int]:
    """艦娘日文名 → 艦船 id（同名取最小 id，即未改造的形態）。"""
    out: dict[str, int] = {}
    for ship in json.loads(START2.read_text(encoding='utf-8'))['api_mst_ship']:
        if ship['api_id'] < 1500:
            out[ship['api_name']] = min(out.get(ship['api_name'], ship['api_id']), ship['api_id'])
    return out


def split_names(text: str, names: dict[str, int]) -> tuple[list[int], list[str]]:
    """空白分隔的艦名；外國艦名含空白（Samuel B.Roberts），所以由長到短接合比對。"""
    words = [w.replace('※', '') for w in text.split()]
    words = [w for w in words if w and not re.fullmatch(r'\*\d+', w)]
    ids: list[int] = []
    missing: list[str] = []
    i = 0
    while i < len(words):
        for j in range(min(len(words), i + 3), i, -1):
            key = ' '.join(words[i:j])
            if key in names:
                ids.append(names[key])
                i = j
                break
        else:
            missing.append(words[i])
            i += 1
    return ids, missing


def extract_drops(map_key: str, page: str, nodes: dict, names: dict[str, int], problems: list[str]) -> None:
    """掉落表的紅字（較難撈到）與藍字（期間限定）。"""
    legend = page.find('入手機会の比較的少ない艦は')
    if legend < 0:
        return
    start = page.find('<table', legend)
    end = page.find('</table>', start)
    raw = page[start:end]
    raw = re.sub(r'<a [^>]*class="[^"]*tooltip[^"]*"[^>]*>.*?</a>', '', raw, flags=re.S)
    # 上色的艦名換成 {R:名} / {B:名}，cell_text 去掉標籤後仍保留
    raw = re.sub(r'<span class="wikicolor" style="color:(Red|Blue)">(.*?)</span>',
                 lambda m: f' {{{m.group(1)[0]}:{re.sub(r"<[^>]+>", " ", m.group(2))}}} ', raw, flags=re.S)
    grid = parse_table(raw)
    for row in grid[1:]:
        if not row:
            continue
        head = re.sub(r'\{[RB]:([^}]*)\}', r'\1', row[0]).split()
        node = head[0] if head else ''
        if not re.fullmatch(r'[A-Z][0-9]?', node):
            continue
        for cell in row[1:]:
            for color, text in re.findall(r'\{([RB]):([^}]*)\}', cell):
                ids, missing = split_names(text, names)
                for name in missing:
                    problems.append(f'{map_key} {node}：掉落艦名對不到 id：{name}')
                key = 'rare' if color == 'R' else 'limited'
                bucket = nodes.setdefault(node, {}).setdefault(key, [])
                bucket.extend(i for i in ids if i not in bucket)


# 海域頁「ドロップ」表尚未收錄、但社群整理已列明節點的限定掉落（艦名以空白分隔）。
# 收錄條件：wikiwiki「期間限定ドロップイベント」的【年の瀬】【Xmas2026】兩表列有該節點，且 2026-12-27 維護後仍有邂逅回報
# （wikiwiki「出撃ドロップ/ログ40」12/27 18:20～12/31 23:07；【年の瀬】表本身就是維護後確認）。
# - 12/27 公告寫鎮守府海域的 Xmas 邂逅結束，但多艘在維護後仍持續有回報，以實測為準；沒有維護後回報的不收
#   （1-1 親潮、早波、浜波；1-2 大淀、狭霧、平戸；1-3 谷風、早霜、清霜；1-4 矢矧、酒匂、鵜来、Mogador 等）。
# - 【Xmas2026】表寫「1-2-L(ボス)」，但 1-2 的 Boss 是 E，依（ボス）對到 E。
# - 2-4 Warspite：同頁留言 2026-12-31 確認兩艦都還會掉。
# - 3-3 Eidsvold、4-5 Béarn：營運公告「鎮守府及び南西諸島海域以外の特別邂逅は早春まで継続」。
# - 2027-01-01 更新開始新春邂逅，1-x、2-4 是否隨之更換尚無節點資料，發版前要複核。
# 海域頁收錄後重跑會與表內藍字合併去重；活動結束、海域頁撤下後一併刪除這裡的條目。
SUPPLEMENTAL_LIMITED: dict[str, dict[str, str]] = {
    '1-1': {'C': '秋雲 風雲 対馬'},
    '1-2': {'E': '秋雲 風雲 対馬 江風 嵐 萩風 択捉 福江 神威'},
    '1-3': {'J': '秋雲 風雲 Janus 対馬 鈴谷 熊野 朝雲 山雲 天津風 時津風 松輪 稲木 朝日 第四号海防艦 第三〇号海防艦 熊野丸'},
    '1-4': {'L': '浦波 秋雲 風雲 対馬 Nevada Ranger 第二十二号海防艦 岸波 伊47'},
    '1-5': {'J': '伊36 熊野丸'},
    '2-4': {'P': 'Warspite Valiant'},
    '3-3': {'M': 'Eidsvold'},
    '4-5': {'T': 'Béarn'},
}


def add_supplemental(map_key: str, nodes: dict, names: dict[str, int], problems: list[str]) -> None:
    for node, text in SUPPLEMENTAL_LIMITED.get(map_key, {}).items():
        ids, missing = split_names(text, names)
        for name in missing:
            problems.append(f'{map_key} {node}：補充限定掉落艦名對不到 id：{name}')
        bucket = nodes.setdefault(node, {}).setdefault('limited', [])
        bucket.extend(i for i in ids if i not in bucket)


def extract_items(page: str) -> list[str]:
    start = page.find('主な出現アイテム')
    if start < 0:
        return []
    row_end = page.find('</tr>', start)
    text = cell_text(page[start:row_end])
    found = [(text.find(word), key) for word, key in ITEMS if word in text]
    return [key for _, key in sorted(found)]


def main() -> None:
    refresh = '--refresh' in sys.argv
    offline = '--offline' in sys.argv
    spots_src = (ROOT / 'utils' / 'map-spots.ts').read_text(encoding='utf-8')
    names = ship_names()
    enemies = enemy_names()
    data: dict[str, dict[str, dict]] = {}
    items: dict[str, list[str]] = {}
    problems: list[str] = []
    for map_key in MAPS:
        page = fetch(map_key, refresh, offline)
        nodes: dict[str, dict] = {}
        extract_enemy(map_key, page, nodes, enemies, problems)
        extract_drops(map_key, page, nodes, names, problems)
        add_supplemental(map_key, nodes, names, problems)
        items[map_key] = extract_items(page)
        # 節點字母必須存在於該圖（utils/map-spots.ts）
        block = re.search(rf"'{re.escape(map_key)}': \{{\s*spots: \{{(.*?)\}}", spots_src)
        valid = set(re.findall(r'"([^"]+)": \[', block.group(1))) if block else set()
        out: dict[str, dict] = {}
        for node in sorted(nodes):
            if node not in valid:
                problems.append(f'{map_key}：{node} 不在地圖節點中，略過')
                continue
            info = nodes[node]
            row: dict = {}
            if info.get('air'):
                row['air'] = sorted(info['air'])
            if info.get('exp'):
                row['exp'] = [min(info['exp']), max(info['exp'])]
            if info.get('kinds'):
                row['kinds'] = [k for k in KIND_ORDER if k in info['kinds']]
            if info.get('radius'):
                row['radius'] = info['radius']
            for key in ('rare', 'limited'):
                if info.get(key):
                    row[key] = info[key]
            if info.get('enemies'):
                row['enemies'] = sorted(info['enemies'])
            if row:
                out[node] = row
        data[map_key] = out
    used = sorted({i for nodes in data.values() for row in nodes.values() for i in row.get('rare', []) + row.get('limited', [])})
    by_id = {v: k for k, v in names.items()}
    lines = ',\n'.join(f"    '{k}': {json.dumps(v, ensure_ascii=False, separators=(',', ':'))}" for k, v in data.items())
    OUT.write_text(
        '// 常規導航的節點資料 —— **產生物，勿手改**：python3 tools/route-nodes/generate.py\n'
        '//\n'
        '// 取自 wikiwiki.jp/kancolle 各海域頁的「敵編成」「ドロップ」表與海域概要（見 THIRD-PARTY-NOTICES.md）。\n'
        '// air：各編成的敵制空值（由小到大、去重，只列大於 0 者）；exp：各編成基本經驗值的最小與最大；kinds：戰鬥種類；\n'
        '// radius：基地航空隊到該點需要的行動半徑；rare／limited：較難撈到／期間限定的掉落艦（艦船 id，未改造形態）；\n'
        '// enemies：會出現的深海棲艦（同名歸為一種，取同名中最小的艦船 id）。\n'
        "export type RouteNodeKind = 'night' | 'sub' | 'raid' | 'aerial' | 'recon' | 'landing' | 'whirlpool' | 'item' | 'none';\n"
        "export type RouteItem = 'fuel' | 'ammo' | 'steel' | 'bauxite' | 'torch' | 'drum' | 'devmat' | 'furniture';\n"
        'export interface RouteNodeInfo {\n'
        '    air?: readonly number[];\n'
        '    exp?: readonly [number, number];\n'
        '    kinds?: readonly RouteNodeKind[];\n'
        '    radius?: number;\n'
        '    rare?: readonly number[];\n'
        '    limited?: readonly number[];\n'
        '    enemies?: readonly number[];\n'
        '}\n\n'
        f'export const ROUTE_NODES: Readonly<Record<string, Readonly<Record<string, RouteNodeInfo>>>> = {{\n{lines},\n}};\n\n'
        '/** 海域概要「主な出現アイテム」：資源點可撿到的道具種類。 */\n'
        f'export const ROUTE_ITEMS: Readonly<Record<string, readonly RouteItem[]>> = {json.dumps(items, ensure_ascii=False, separators=(",", ":"))};\n\n'
        '/** 掉落艦的日文原名：譯名表缺譯時的回退。 */\n'
        f'export const DROP_SHIP_JA: Readonly<Record<number, string>> = {json.dumps({i: by_id[i] for i in used}, ensure_ascii=False, separators=(",", ":"))};\n',
        encoding='utf-8')
    kinds = len({i for nodes in data.values() for row in nodes.values() for i in row.get('enemies', [])})
    print(f'寫入 {OUT.relative_to(ROOT)}：{sum(len(v) for v in data.values())} 個節點、掉落艦 {len(used)} 種、深海棲艦 {kinds} 種')
    for p in problems:
        print('!', p)


if __name__ == '__main__':
    main()
