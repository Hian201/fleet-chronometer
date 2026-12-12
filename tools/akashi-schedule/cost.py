"""改修配方產生器：wikiwiki「改修表」的消耗與更新 → utils/akashi-cost-data.ts。

由 generate.py 的 main() 呼叫，與日程共用快取、名稱對照（Master、別名表）、二番艦欄解析
（parse_helper_cell）與形態展開（expand）。規則依據 docs/akashi-cost-plan.md「配方產生器的條件解析」。

── 表格結構 ───────────────────────────────────────────────────────────
一列 16 欄：裝備、改修值、資源、開發資材、改修資材、消費裝備／アイテム、（空欄）、日～土、二番艦、更新先。
各欄都有 rowspan，所以先展開成格子表，每格保留原始識別（同一個 Cell 物件）與起訖列，不以文字去重。
- 以新出現的「初期」儲存格切子區塊（同一裝備可有多個）；普通段階（初期、★6～★9）在子區塊內共用。
- 「★max」是更新消耗；以二番艦儲存格最右邊的更新欄（⇒目標）決定誰能更新、更新去哪。
  子區塊只有一個有效 ★max 消耗格時直接配對，有多個時以列範圍交集配對，無法唯一對應就回報、不猜。
- 二番艦的涵蓋範圍沿用日程的規則，包含「較具體的記載優先」；該規則以整件裝備為範圍，跨子區塊成立。

── 曜日三態 ───────────────────────────────────────────────────────────
◯ 可用、× 不可用、其餘（?、-、未辨識的符號）列為待確認，不當作開放或關閉。
「※」或帶「更新不可」提示的格子：該日普通改修照常，只排除本分支當日的更新；
「※」沒有提示時，要更新欄有「曜日で更新先が分岐」且點名該二番艦才採用這個解讀，否則列為待確認。
"""
from __future__ import annotations

import html
import json
import re
from collections import defaultdict
from typing import Any

from generate import (BR, FLAG_OFF, FLAG_ON, ROOT, SOLO, TAG, TOOLTIP, Entry, Master, expand, normalize,
                      parse_helper_cell, specific_items, text_of)

OUT = ROOT / 'utils' / 'akashi-cost-data.ts'
CATALOG = ROOT / 'utils' / 'item-catalog.ts'
DEFAULT_CAP = 10

C_GEAR, C_STAGE, C_RES, C_DEV, C_SCREW, C_ITEMS, C_DAY0, C_HELPER, C_UPDATE, WIDTH = 0, 1, 2, 3, 4, 5, 7, 14, 15, 16
DEL = re.compile(r'<del>.*?</del>', re.S)
CELL_ATTR = re.compile(r'<(td|th)((?:\s[^>]*)?)>(.*?)</\1>', re.S)
SPAN = re.compile(r'(rowspan|colspan)="?(\d+)')
TIP_ATTR = re.compile(r'data-tooltip-content="([^"]*)"')
RES = re.compile(r'燃:(\d+)弾:(\d+)鋼:(\d+)ボ:(\d+)')
RATE = re.compile(r'([\d?？]+)/([\d?？]+)')
ITEM = re.compile(r'(.+?)\s*[x×]\s*(\d+)')
CAP_LABEL = re.compile(r'初期\s*[～~]\s*★\s*(\d+)')
STAR_LABEL = re.compile(r'★\s*(\d+)')
TARGET_STAR = re.compile(r'(.+?)\s*★\+(\d+)')
NO_RECIPE = 'no-recipe'
DAY_CHARS = '日月火水木金土'
BRANCH_NOTE = '曜日で更新先が分岐'


class Cell:
    """展開後格子表的一格；跨列的格子在每一列指向同一個物件。row／rows 是表內起始列與跨列數。"""

    def __init__(self, raw_html: str, row: int, rows: int) -> None:
        self.html = DEL.sub('', raw_html)  # <del> 是已作廢的舊值
        self.row, self.rows = row, rows
        self.text = text_of(self.html)
        self.tips = [TAG.sub('', html.unescape(t)).strip() for t in TIP_ATTR.findall(self.html)]

    @property
    def end(self) -> int:
        return self.row + self.rows


def build_grid(table: str) -> list[list[Cell]]:
    rows = re.findall(r'<tr[ >].*?</tr>', table, re.S)[2:]  # 前兩列是表頭
    occupied: dict[tuple[int, int], Cell] = {}
    grid: list[list[Cell]] = []
    for r, row in enumerate(rows):
        line: list[Cell] = []
        for m in CELL_ATTR.finditer(row):
            while (r, len(line)) in occupied:
                line.append(occupied[(r, len(line))])
            spans = {k: int(v) for k, v in SPAN.findall(m.group(2))}
            cell = Cell(m.group(3), r, spans.get('rowspan', 1))
            for _ in range(spans.get('colspan', 1)):
                for dr in range(1, cell.rows):
                    occupied[(r + dr, len(line))] = cell
                line.append(cell)
        while (r, len(line)) in occupied:
            line.append(occupied[(r, len(line))])
        if len(line) != WIDTH:
            raise ValueError(f'改修表一列不是 {WIDTH} 欄：{len(line)} 欄（{line[0].text if line else ""}）')
        grid.append(line)
    return grid


def lines_of(cell: Cell) -> list[str]:
    """儲存格以 <br> 切行的純文字（空行略過）。"""
    return [t for t in (text_of(TOOLTIP.sub('', part)) for part in BR.split(cell.html)) if t]


def day_text(cell: Cell) -> str:
    return cell.text.replace('　', ' ').strip()


# ── 名稱對照 ───────────────────────────────────────────────────────────
def load_catalog() -> dict[str, tuple[str, int] | None]:
    """道具目錄的日文名 → ('u'|'m', id)；None＝目錄有但沒有對應的消耗種類（payitem）。slotitem 走裝備名稱。"""
    result: dict[str, tuple[str, int] | None] = {}
    pattern = re.compile(r"countSource: \{ kind: '(\w+)'(?:, (?:id|apiId): (\d+))?[^}]*\}, names: \{[^}]*?ja: '([^']*)'")
    for kind, ident, ja in pattern.findall(CATALOG.read_text(encoding='utf-8')):
        if kind == 'useitem':
            result[normalize(ja)] = ('u', int(ident))
        elif kind == 'material':
            result[normalize(ja)] = ('m', int(ident))
        elif kind == 'payitem':
            result[normalize(ja)] = None
    return result


class Report:
    def __init__(self) -> None:
        self.unmatched: list[str] = []
        self.unmatched_ships: list[str] = []  # 二番艦名稱：日程產生器已回報、改不了 start2，只列出，不計入非零結束
        self.ambiguous: list[str] = []
        self.pending: list[tuple] = []  # 待確認曜日
        self.special: list[tuple] = []  # 已依註記解讀的曜日
        self.notes: list[str] = []  # 不影響結果、但語意未明的記載

    def unmatch(self, what: str) -> None:
        if what not in self.unmatched:
            self.unmatched.append(what)

    def ambiguity(self, what: str) -> None:
        if what not in self.ambiguous:
            self.ambiguous.append(what)


# ── 解析 ───────────────────────────────────────────────────────────────
class StageCost:
    """一個段階或更新的消耗格組合（三欄原始儲存格的識別）與解析後的值。"""

    def __init__(self, cells: tuple[Cell, Cell, Cell]) -> None:
        self.cells = cells
        self.key = tuple(id(c) for c in cells)
        self.rows = (min(c.row for c in cells), max(c.end for c in cells))
        self.value: dict[str, Any] | None = None  # None＝無配方（-/-）


class Stage:
    def __init__(self, label: str, start: int | None, cell: Cell) -> None:
        self.label, self.start, self.cell = label, start, cell  # start：初期 0、★N 為 N、★max 為 None
        self.costs: list[StageCost] = []


class HelperCell:
    """二番艦儲存格：同一格的艦名共用曜日與更新欄。"""

    def __init__(self, cell: Cell, update: Cell) -> None:
        self.cell, self.update = cell, update
        self.items: list[dict[str, Any]] = []  # 每個艦名一項：entry、ids、covered、raw、diff、ships
        self.normal: set[int] = set()  # 普通改修可用的曜日
        self.upgrade: set[int] = set()  # 更新可用的曜日
        self.unknown: set[int] = set()


class Block:
    def __init__(self, gear_name: str, grid: list[list[Cell]], r0: int, r1: int) -> None:
        self.gear_name, self.grid, self.r0, self.r1 = gear_name, grid, r0, r1
        self.gear: int | None = None
        self.res: list[int] | None = None
        self.stages: list[Stage] = []
        self.helpers: list[HelperCell] = []


def split_blocks(grid: list[list[Cell]]) -> list[Block]:
    starts = [r for r, line in enumerate(grid) if line[C_STAGE].row == r and line[C_STAGE].text.startswith('初期')]
    blocks = []
    for i, r0 in enumerate(starts):
        r1 = starts[i + 1] if i + 1 < len(starts) else len(grid)
        blocks.append(Block(grid[r0][C_GEAR].text, grid, r0, r1))
    return blocks


def parse_stage_label(text: str) -> int | None:
    """改修值欄 → 起始星級（初期 0、★N 為 N、★max 為 None）。「初期～★N」的上限由日程產生器的 caps 提供。"""
    if text == '初期' or CAP_LABEL.fullmatch(text):
        return 0
    if text == '★max':
        return None
    star = STAR_LABEL.fullmatch(text)
    if star:
        return int(star.group(1))
    raise ValueError(f'改修值欄的寫法不認得：{text}')


def parse_rate(text: str) -> Any:
    """'a/b' → [一般, 確實化]；'?' → None；'-/-' → NO_RECIPE；其餘 raise。"""
    if text == '-/-':
        return NO_RECIPE
    match = RATE.fullmatch(text)
    if not match:
        raise ValueError(f'資材欄的寫法不認得：{text}')
    return [None if '?' in v or '？' in v else int(v) for v in match.groups()]


class Parser:
    def __init__(self, master: Master, report: Report) -> None:
        self.master, self.report = master, report
        self.catalog = load_catalog()

    # 消耗品 ─────────────────────────────────────────────────────────────
    def parse_items(self, cell: Cell, gear_id: int, where: str) -> list[list[Any]] | None:
        refs: list[list[Any]] = []
        ok = True
        for line in lines_of(cell):
            if line in ('なし', '-'):
                continue
            match = ITEM.fullmatch(line)
            if not match:
                self.report.ambiguity(f'{where}：消耗欄寫法不認得「{line}」')
                ok = False
                continue
            name, count = match.group(1), int(match.group(2))
            if name == '同装備':
                refs.append(['s', gear_id, count])
                continue
            key = normalize(name)
            if key in self.catalog:
                ref = self.catalog[key]
                if ref is None:
                    self.report.unmatch(f'{where}：消耗品「{name}」在道具目錄沒有對應的持有量來源')
                    ok = False
                else:
                    refs.append([ref[0], ref[1], count])
                continue
            ids = self.master.find_gear(name)
            if not ids:
                self.report.unmatch(f'{where}：消耗品「{name}」對不到道具目錄或裝備')
                ok = False
            elif len(ids) > 1:
                self.report.ambiguity(f'{where}：消耗裝備「{name}」同名多筆 {ids}')
                ok = False
            else:
                refs.append(['s', ids[0], count])
        return refs if ok else None

    def parse_cost(self, cost: StageCost, gear_id: int, where: str) -> None:
        dev_cell, screw_cell, items_cell = cost.cells
        try:
            dev, screw = parse_rate(dev_cell.text), parse_rate(screw_cell.text)
        except ValueError as error:
            self.report.ambiguity(f'{where}：{error}')
            return
        if dev == NO_RECIPE and screw == NO_RECIPE:
            return
        if dev == NO_RECIPE or screw == NO_RECIPE:
            self.report.ambiguity(f'{where}：開發資材與改修資材只有一欄是 -/-')
            return
        items = self.parse_items(items_cell, gear_id, where)
        if items is not None:
            cost.value = {'dev': dev, 'screw': screw, 'items': items}

    # 子區塊 ─────────────────────────────────────────────────────────────
    def parse_block(self, block: Block) -> bool:
        grid = block.grid
        name = block.gear_name
        ids = self.master.find_gear(name)
        if not ids:
            self.report.unmatch(f'裝備「{name}」對不到 start2')
            return False
        if len(ids) > 1:
            self.report.ambiguity(f'裝備「{name}」同名多筆 {ids}')
            return False
        block.gear = ids[0]
        where = f'{name}（{block.r0}）'
        res = {c.text for c in (grid[r][C_RES] for r in range(block.r0, block.r1))}
        matches = [RES.fullmatch(t) for t in res]
        if len(res) != 1 or not matches[0]:
            self.report.ambiguity(f'{where}：資源欄不唯一或寫法不認得 {sorted(res)}')
            return False
        block.res = [int(v) for v in matches[0].groups()]
        for r in range(block.r0, block.r1):
            cell = grid[r][C_STAGE]
            if cell.row != r:
                continue
            label, start = cell.text, parse_stage_label(cell.text)
            if any(s.label == label for s in block.stages):
                self.report.ambiguity(f'{where}：段階「{label}」在同一子區塊重複')
            stage = Stage(label, start, cell)
            for rr in range(r, min(cell.end, block.r1)):
                cells = (grid[rr][C_DEV], grid[rr][C_SCREW], grid[rr][C_ITEMS])
                if not any(s.key == tuple(id(c) for c in cells) for s in stage.costs):
                    stage.costs.append(StageCost(cells))
            for cost in stage.costs:
                self.parse_cost(cost, block.gear, f'{where}{label}')
            block.stages.append(stage)
            if start is not None and len(stage.costs) > 1:
                self.report.ambiguity(f'{where}：段階「{label}」有 {len(stage.costs)} 組不同的消耗格')
        self.parse_helpers(block, where)
        return True

    def parse_helpers(self, block: Block, where: str) -> None:
        grid = block.grid
        for r in range(block.r0, block.r1):
            cell = grid[r][C_HELPER]
            if cell.row != r:
                continue
            updates = {id(grid[rr][C_UPDATE]): grid[rr][C_UPDATE] for rr in range(r, min(cell.end, block.r1))}
            if len(updates) != 1:
                self.report.ambiguity(f'{where}：二番艦「{cell.text}」橫跨 {len(updates)} 個更新欄儲存格')
            helper = HelperCell(cell, next(iter(updates.values())))
            for name, notes in parse_helper_cell(cell.html, self.master):
                entry = Entry(block.gear_name, None if name == '-' else name, 0, notes)
                item: dict[str, Any] = {'entry': entry, 'diff': set(), 'ships': set(), 'ids': [], 'covered': set(), 'raw': set()}
                if entry.base is not None:
                    ids = self.master.find_ships(entry.base)
                    if not ids:
                        self.report.unmatched_ships.append(f'{where}：二番艦「{entry.base}」對不到 start2')
                        continue
                    item['ids'] = ids
                    item['covered'] = expand(self.master, entry, ids, item['diff'])
                    item['raw'] = set().union(*(self.master.desc(sid) for sid in ids))
                helper.items.append(item)
            self.parse_days(block, helper, where)
            block.helpers.append(helper)

    def stage_names(self, block: Block, cell: Cell) -> str:
        names = [s.label for s in block.stages if s.cell.row < cell.end and cell.row < s.cell.end]
        return '/'.join(names)

    def parse_days(self, block: Block, helper: HelperCell, where: str) -> None:
        grid, cell = block.grid, helper.cell
        names = [it['entry'].base or '明石單獨' for it in helper.items]
        update_notes = ' '.join(lines_of(helper.update))
        for d in range(7):
            day = grid[cell.row][C_DAY0 + d]
            if day.row != cell.row or day.rows != cell.rows:
                self.report.ambiguity(f'{where}：二番艦「{cell.text}」的{DAY_CHARS[d]}曜格跨列範圍與二番艦格不一致')
            text, tips = day_text(day), day.tips
            stages = self.stage_names(block, cell)
            row = (block.gear_name, stages, cell.text.replace('　', ' '), DAY_CHARS[d], text, '／'.join(tips))
            no_update = '更新不可' in tips
            if text in FLAG_ON:
                helper.normal.add(d)
                if not no_update:
                    helper.upgrade.add(d)
                if no_update:
                    self.report.special.append(row + ('普通改修可用、更新不可（提示）',))
                elif tips:
                    self.report.pending.append(row + ('◯ 的提示未知，僅採計◯',))
            elif text in FLAG_OFF:
                continue
            elif text == '※' and no_update:
                helper.normal.add(d)
                self.report.special.append(row + ('普通改修可用、更新不可（提示）',))
            elif text == '※' and not tips and BRANCH_NOTE in update_notes and any(n and n in update_notes for n in names):
                helper.normal.add(d)
                self.report.special.append(row + ('普通改修可用、本分支不更新（更新欄註記：曜日で更新先が分岐）',))
            else:
                helper.unknown.add(d)
                self.report.pending.append(row + ('不當作開放或關閉',))


# ── 組裝 ───────────────────────────────────────────────────────────────
def parse_update(cell: Cell, master: Master, report: Report, where: str) -> tuple[str, Any]:
    """更新欄 → ('update', (目標裝備 id, 產出星級或 None)) | ('partial', None) | ('none', None)。"""
    lines = lines_of(cell)
    if not lines or lines[0] == '⇒更新不可' or lines[0].startswith('更新不可'):
        return 'none', None
    if lines[0].startswith('更新は一部の曜日のみ'):
        return 'partial', None
    if not lines[0].startswith('⇒'):
        report.notes.append(f'{where}：更新欄的文字不認得「{lines[0]}」，視為沒有更新')
        return 'none', None
    target = lines[0][1:].strip()
    rest = lines[1:]
    if not target:  # 「⇒」後面的舊目標已被刪除線劃掉，新目標在下一行
        if not rest or rest[0].startswith('※'):
            return 'none', None
        target, rest = rest[0], rest[1:]
    if TIP_ATTR.search(cell.html):
        report.notes.append(f'{where}：更新欄有 tooltip（{"／".join(cell.tips)}），語意未明，只採目標本身')
    star: int | None = 0
    match = TARGET_STAR.fullmatch(target)
    if match:
        target, star = match.group(1), int(match.group(2))
    elif '★' in target:
        star = None
        report.notes.append(f'{where}：更新目標「{target}」的星級寫法不認得，星級記為未知')
    ids = master.find_gear(target)
    if not ids:
        report.unmatch(f'{where}：更新目標「{target}」對不到 start2')
        return 'none', None
    if len(ids) > 1:
        report.ambiguity(f'{where}：更新目標「{target}」同名多筆 {ids}')
        return 'none', None
    return 'update', (ids[0], star)


def days_text(days: set[int]) -> str:
    return ''.join(str(d) for d in sorted(days))


def helper_json(ships: set[int], normal: set[int], unknown: set[int]) -> dict[str, Any] | None:
    if not normal and not unknown:
        return None
    obj: dict[str, Any] = {'ships': sorted(ships), 'days': days_text(normal)}
    if unknown:
        obj['unknownDays'] = days_text(unknown)
    return obj


def rows_overlap(a: tuple[int, int], b: tuple[int, int]) -> bool:
    return a[0] < b[1] and b[0] < a[1]


def build_blocks(page: str, master: Master, report: Report) -> list[Block]:
    parser = Parser(master, report)
    blocks: list[Block] = []
    for table in re.findall(r'<table.*?</table>', page, re.S):
        if '改修する装備' not in table[:600]:
            continue
        for block in split_blocks(build_grid(table)):
            if parser.parse_block(block):
                blocks.append(block)
    # 二番艦的涵蓋範圍：整件裝備內較具體的記載優先
    by_gear: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for block in blocks:
        for helper in block.helpers:
            by_gear[block.gear_name].extend(it for it in helper.items if it['entry'].base is not None)
    for items in by_gear.values():
        tuples = [(it['entry'], it['ids'], it['covered'], it['raw'], it) for it in items]
        for sid in {s for it in items for s in it['covered']}:
            for keep in specific_items(master, [t for t in tuples if sid in t[3]]):
                if sid in keep[2]:
                    keep[4]['ships'].add(sid)
    return blocks


def assemble(blocks: list[Block], master: Master, caps: dict[str, int], report: Report) -> tuple[list[dict[str, Any]], dict[str, int]]:
    result: list[dict[str, Any]] = []
    stats = {'upgrades': 0, 'costs': 0, 'starred': 0}
    for block in blocks:
        where = f'{block.gear_name}（{block.r0}）'
        cap = caps.get(block.gear_name, DEFAULT_CAP)
        normal_stages = [s for s in block.stages if s.start is not None]
        stages = []
        for i, stage in enumerate(normal_stages):
            value = stage.costs[0].value if stage.costs else None
            if value is None:
                continue
            end = min(normal_stages[i + 1].start if i + 1 < len(normal_stages) else cap, cap)
            if end <= stage.start:
                report.ambiguity(f'{where}：段階「{stage.label}」的起點 ★{stage.start} 不低於改修上限 ★{cap}')
                continue
            stages.append([stage.start, end, value])
        # 更新：以最右更新欄配對 ★max 消耗格
        max_costs = [c for s in block.stages if s.label == '★max' for c in s.costs if c.value is not None]
        upgrades: dict[tuple, dict[str, Any]] = {}
        parsed: dict[int, tuple[str, Any]] = {}
        for helper in block.helpers:
            key = id(helper.update)
            if key not in parsed:
                parsed[key] = parse_update(helper.update, master, report, where)
        for helper in block.helpers:
            kind, target = parsed[id(helper.update)]
            if kind == 'partial':
                names = {s for it in helper.items for s in it['ships']}
                companions = [h for h in block.helpers if parsed[id(h.update)][0] == 'update'
                              and names & {s for it in h.items for s in it['ships']}]
                report.notes.append(f'{where}：二番艦「{helper.cell.text}」的更新欄為「更新は一部の曜日のみ」，'
                                    + ('已回查同子區塊另列的更新條件' if companions else '同子區塊找不到另列的更新條件（缺漏）'))
                continue
            if kind != 'update':
                continue
            cost = pick_cost(max_costs, helper.update, where, report)
            if cost is None:
                continue
            to, star = target
            upgrade = upgrades.setdefault((to, star, cost.key), {'to': to, 'star': star, 'cost': cost.value, 'helpers': [], '_cost': cost})
            ships = {s for it in helper.items for s in it['ships'] - it['diff']}
            obj = helper_json(ships, helper.upgrade, helper.unknown)
            if obj:
                upgrade['helpers'].append(obj)
        for upgrade in upgrades.values():
            stats['upgrades'] += 1
            stats['starred'] += bool(upgrade['star'])
        stats['costs'] += len({u['_cost'].key for u in upgrades.values()})
        helpers = []
        for helper in block.helpers:
            ships = {s for it in helper.items for s in it['ships']}
            solo = any(it['entry'].base is None for it in helper.items)
            if not ships and not solo:
                continue
            obj = helper_json(ships, helper.normal, helper.unknown)
            if obj:
                helpers.append(obj)
        result.append({'gear': block.gear, 'res': block.res, 'stages': stages, 'helpers': helpers,
                       'upgrades': [{k: v for k, v in u.items() if k != '_cost'} for u in upgrades.values()]})
    return result, stats


def pick_cost(max_costs: list[StageCost], update: Cell, where: str, report: Report) -> StageCost | None:
    if len(max_costs) == 1:
        return max_costs[0]
    if not max_costs:
        report.ambiguity(f'{where}：有更新目標但同子區塊沒有可用的 ★max 消耗格')
        return None
    hit = [c for c in max_costs if rows_overlap(c.rows, (update.row, update.end))]
    if len(hit) != 1:
        report.ambiguity(f'{where}：更新欄與 {len(hit)} 組 ★max 消耗格的列範圍相交，無法唯一配對')
        return None
    return hit[0]


# ── 與日程比對 ─────────────────────────────────────────────────────────
def compare_schedule(blocks: list[Block], schedule: dict[str, dict[int, int]]) -> list[str]:
    """成本資料的二番艦與曜日聯集 vs 日程產物（wiki 部分）；只列差異，供人工核對。"""
    mine: dict[str, dict[int, int]] = defaultdict(dict)
    for block in blocks:
        for helper in block.helpers:
            bits = sum(1 << d for d in helper.normal)
            solo = any(it['entry'].base is None for it in helper.items)
            ships = {s for it in helper.items for s in it['ships']} | ({SOLO} if solo else set())
            for sid in ships:
                mine[block.gear_name][sid] = mine[block.gear_name].get(sid, 0) | bits
    lines = []
    for gear in sorted(set(mine) | set(schedule)):
        a = {s: b for s, b in mine.get(gear, {}).items() if b}
        b = {s: v for s, v in schedule.get(gear, {}).items() if v}
        if a != b:
            sids = sorted(s for s in set(a) | set(b) if a.get(s, 0) != b.get(s, 0))
            lines.append(f'  {gear}：二番艦 {sids}（成本 {[a.get(s, 0) for s in sids]}／日程 {[b.get(s, 0) for s in sids]}，週位元）')
    return lines


# ── 輸出 ───────────────────────────────────────────────────────────────
def ts_literal(value: Any) -> str:
    text = json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    return re.sub(r'"(\w+)":', r'\1:', text).replace('"', "'")


def render(blocks: list[dict[str, Any]], wiki_modified: str) -> str:
    return (
        '// 改修配方資料（純資料，無 chrome.*）。\n'
        '//\n'
        '// **本檔由 tools/akashi-schedule/generate.py（cost.py）產生，請勿手改**——來源為 wikiwiki.jp/kancolle 改修表\n'
        f'// （Last-modified {wiki_modified}）。重跑：python3 tools/akashi-schedule/generate.py --offline\n'
        '// 艦名、裝備名、道具名已換成 master id／道具 id；同一裝備的每個「初期」子區塊各一筆。\n'
        '\n'
        '/** [一般, 確實化]；wiki 未記載或為「?」時為 null，不以 0 代替。 */\n'
        'export type AkashiRate = readonly [number | null, number | null];\n'
        "/** 消耗品：['s', 裝備 master id, 數量] | ['u', useitem id, 數量] | ['m', api_material id, 數量]。 */\n"
        "export type AkashiCostRef = readonly ['s' | 'u' | 'm', number, number];\n"
        'export interface AkashiStepCost { dev: AkashiRate; screw: AkashiRate; items: readonly AkashiCostRef[] }\n'
        "/** ships 為展開後的艦娘 master id（升冪），空陣列＝明石單獨；days／unknownDays 為 '0'～'6'（日～土）組成的字串。 */\n"
        'export interface AkashiCostHelper { ships: readonly number[]; days: string; unknownDays?: string }\n'
        'export interface AkashiUpgrade { to: number; star: number | null; cost: AkashiStepCost; helpers: readonly AkashiCostHelper[] }\n'
        'export interface AkashiCostBlock {\n'
        '    gear: number;\n'
        '    /** 燃、彈、鋼、鋁，每次改修消耗 */\n'
        '    res: readonly [number, number, number, number];\n'
        '    /** [起始星級含, 結束星級不含, 成本]；沒有配方（-/-）的段不輸出 */\n'
        '    stages: readonly (readonly [number, number, AkashiStepCost])[];\n'
        '    /** 本子區塊全部二番艦與曜日（普通改修適用） */\n'
        '    helpers: readonly AkashiCostHelper[];\n'
        '    upgrades: readonly AkashiUpgrade[];\n'
        '}\n'
        '\n'
        '/** 產生物，勿手改。 */\n'
        f"export const AKASHI_COST_SOURCE: {{ readonly wikiLastModified: string }} = {{ wikiLastModified: '{wiki_modified}' }};\n"
        '\n'
        '/** 每個「初期」子區塊一筆，依 wiki 出現順序。 */\n'
        'export const AKASHI_COST_BLOCKS: readonly AkashiCostBlock[] = [\n'
        + ''.join(f'    {ts_literal(b)},\n' for b in blocks)
        + '];\n'
    )


def run(page: str, master: Master, wiki_modified: str, caps: dict[str, int], schedule: dict[str, dict[int, int]]) -> int:
    """解析、寫檔並印出報告；回傳未配對與歧義的總筆數（非零時 generate.py 以非零碼結束）。"""
    report = Report()
    blocks = build_blocks(page, master, report)
    out, stats = assemble(blocks, master, caps, report)
    OUT.write_text(render(out, wiki_modified), encoding='utf-8')
    print('── 改修配方 ──')
    print(f'起始裝備 {len({b["gear"] for b in out})}、初期子區塊 {len(out)}、有效更新消耗 {stats["costs"]}'
          f'（更新 {stats["upgrades"]} 筆）、帶星更新結果 {stats["starred"]}')
    print(f'未配對名稱（{len(report.unmatched)}）：{report.unmatched}')
    print(f'二番艦名稱對不到 start2（{len(report.unmatched_ships)}，與日程相同，不計入非零結束）：{report.unmatched_ships}')
    print(f'配對歧義（{len(report.ambiguous)}）：{report.ambiguous}')
    print(f'待確認曜日（{len(report.pending)}；裝備、階段、二番艦、星期、原值、提示、處理）：')
    for row in report.pending:
        print('  ' + ' | '.join(row))
    print(f'已依註記解讀的特殊曜日（{len(report.special)}；同上）：')
    for row in report.special:
        print('  ' + ' | '.join(row))
    print(f'語意未明的記載（{len(report.notes)}）：')
    for note in report.notes:
        print('  ' + note)
    diff = compare_schedule(blocks, schedule)
    print(f'與日程產物的二番艦曜日差異（{len(diff)} 件裝備）：')
    print('\n'.join(diff))
    print(f'{OUT.relative_to(ROOT)}：{len(out)} 個子區塊')
    return len(report.unmatched) + len(report.ambiguous)
