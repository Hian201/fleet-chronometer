// 離線重播提取器 viewer.html 的產生器——回傳一份「單檔、離線、零擴充」的 HTML 字串，
// 由 backup 分區寫進備份資料夾。任何人用瀏覽器開它、載入完整備份 JSON
// （檔名如 kanmusu-backup-YYYY-MM-DD-HHmmss.json，亦相容舊 kanmusu-backup.json）就能
// 逐場提取 KC3Kai battleplayer 物件（複製或開公開重播頁），完全不需要安裝本擴充、
// 不需要登入。因為每筆 replay 存的就是原封不動的 KC3Kai 相容原始戰鬥封包，這裡把
// utils/replay.ts 的 toKc3Replay() 內聯進去即可自足（純資料轉換、無任何 chrome.*）。
//
// 刻意零外部資源（CSP/離線友善）：樣式內聯、無外部字型/腳本；唯一外連是使用者主動
// 點「開啟重播頁」時跳轉到 KC3Kai 公開的 battleplayer.html。
//
// 安全：此頁在 file://／一般瀏覽器開啟、無擴充 CSP，載入的 JSON 不可信。
// 內嵌 esc 必須涵蓋屬性語境；rank 進 class 前必須白名單。下方匯出的 helper 與
// HTML 內嵌腳本必須語意一致（tests/viewer-html.test.ts 雙邊把關）。

import { LZ_STRING_URI_BROWSER_SRC } from '../../utils/lz-string-uri';

/** 文字節點與屬性值皆安全的 HTML 跳脫（& < > " '）。 */
export function viewerEsc(s: unknown): string {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** rank → class 用字母；僅 S/A/B/C/D，其餘回空（不進 class）。 */
export function viewerRankClass(rank: unknown): string {
    const r = String(rank ?? '').trim().toUpperCase();
    return r === 'S' || r === 'A' || r === 'B' || r === 'C' || r === 'D' ? r : '';
}

/**
 * rank 欄位 markup：class 只吃白名單字母，文字節點另走完整 esc。
 * 與內嵌腳本的組字規則一致，供單元測試直接餵惡意字串。
 */
export function viewerRankCellHtml(rankText: unknown): string {
    const text = rankText == null ? '' : String(rankText);
    const rc = viewerRankClass(text);
    return `<td class="rank${rc ? ` ${rc}` : ''}">${viewerEsc(text || '—')}</td>`;
}

export function viewerHtml(): string {
    // 注意：此字串整段會被寫成獨立 .html，內部的 JS 在使用者瀏覽器執行，與擴充無關。
    // esc／rankClass 的語意必須與上方匯出 helper 一致。
    return `<!doctype html>
<html lang="zh-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>艦隊重播提取器 — Kanmusu Replay Extractor</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 system-ui, "Segoe UI", "Hiragino Sans", "Noto Sans TC", sans-serif;
         background: #1b1712; color: #e8ddcd; padding: 24px; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .sub { color: #a89880; font-size: 12px; margin: 0 0 20px; }
  .bar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 16px; }
  button, label.file { background: #3a2f22; color: #f0e6d6; border: 1px solid #5a4a35;
         border-radius: 6px; padding: 7px 12px; font-size: 13px; cursor: pointer; }
  button:hover, label.file:hover { background: #4a3c2c; }
  button:disabled { opacity: .5; cursor: default; }
  input[type=file] { display: none; }
  .status { color: #a89880; font-size: 12px; }
  table { border-collapse: collapse; width: 100%; margin-top: 8px; }
  th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid #33291d; font-size: 13px; white-space: nowrap; }
  th { color: #a89880; font-weight: 600; position: sticky; top: 0; background: #1b1712; }
  tr:hover td { background: #241d15; }
  .rank { font-weight: 700; }
  .rank.S { color: #ffd257; } .rank.A { color: #9fe07a; } .rank.B { color: #7ac8e0; }
  .rank.C, .rank.D { color: #e08a7a; }
  .diff { color: #e0a3d0; font-weight: 600; }
  .act { display: flex; gap: 6px; }
  .act button { padding: 4px 9px; font-size: 12px; }
  .empty { color: #8a7a62; padding: 24px 0; }
  code { background: #2a2118; padding: 1px 5px; border-radius: 4px; }
</style>
</head>
<body>
<h1>艦隊重播提取器</h1>
<p class="sub">載入完整備份 JSON（檔名如 <code>kanmusu-backup-YYYY-MM-DD-HHmmss.json</code>，亦相容舊的 <code>kanmusu-backup.json</code> 與 <code>kanmusu-replays.json</code>），挑任一場出擊複製 KC3Kai battleplayer 物件或直接開啟重播頁。此頁離線運作、與擴充無關。按「開啟重播頁」時，該場出擊的艦隊與戰鬥資料會放進網址交給外部重播網站，不含提督暱稱。</p>
<div class="bar">
  <label class="file">載入完整備份 JSON<input type="file" id="f" accept="application/json,.json"></label>
  <span class="status" id="st">尚未載入檔案。</span>
</div>
<div id="out"></div>

<script>
"use strict";
var BATTLEPLAYER = "https://kc3kai.github.io/kancolle-replay/battleplayer.html";
var DIFF = { 1: "甲", 2: "乙", 3: "丙", 4: "丁" };
${LZ_STRING_URI_BROWSER_SRC}

// utils/replay.ts toKc3Replay() 的內聯版（欄位命名對齊 KC3Kai）。
function repairLegacyFleet(row) {
  if (!(row.combined > 0) || row.fleetnum === 1) return row;
  var fleet = row.fleetnum === 2 ? row.fleet2 : row.fleetnum === 3 ? row.fleet3 : row.fleetnum === 4 ? row.fleet4 : null;
  if (!fleet || !fleet.length || !fleet.every(function (s) {
    return Number.isFinite(s.nowhp) && Number.isFinite(s.maxhp) && s.nowhp >= 0 && s.maxhp > 0;
  })) return row;
  return Object.assign({}, row, { combined: 0, fleet1: fleet, fleet2: [] });
}
function toKc3(row) {
  row = repairLegacyFleet(row);
  var playerFleetnum = row.combined === 0 ? 1 : row.fleetnum;
  var ship = function (s) {
    var out = { mst_id: s.mst_id, lv: s.lv, level: s.lv, equip: s.equip, stars: s.stars, ace: s.ace,
             exequip: s.exequip, nowhps: s.nowhp, maxhps: s.maxhp };
    if (s.exstars !== undefined) out.exstars = s.exstars;
    if (s.exace !== undefined) out.exace = s.exace;
    return out;
  };
  return {
    version: 4, combined: row.combined, fleetnum: playerFleetnum,
    ...(playerFleetnum !== row.fleetnum ? { sourceFleetnum: row.fleetnum } : {}),
    fleet1: (row.fleet1 || []).map(ship), fleet2: (row.fleet2 || []).map(ship),
    // KC3Kai 對沒有夜戰的節點仍要求空物件；null 會讓 player.js 的 Object.keys() 中止。
    battles: (row.battles || []).map(function (b) { return { node: b.node, data: b.data, yasen: b.yasen || {} }; }),
    world: row.world, mapnum: row.mapnum, diff: row.diff, time: Math.floor(row.ts / 1000), hq: row.nickname
  };
}

function lastRank(row) {
  var bs = Array.isArray(row.battles) ? row.battles : [];
  for (var i = bs.length - 1; i >= 0; i--) if (bs[i].rank) return bs[i].rank;
  return "";
}
// 屬性／文字皆安全（與匯出的 viewerEsc 語意一致）。
function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
// class 白名單（與匯出的 viewerRankClass 語意一致）；非 S/A/B/C/D 不進 class。
function rankClass(rank) {
  var r = String(rank == null ? "" : rank).trim().toUpperCase();
  return r === "S" || r === "A" || r === "B" || r === "C" || r === "D" ? r : "";
}
// 日期一律年/月/日（同 utils/date-format.ts；這段跑在匯出的獨立 HTML 裡，不能 import）
function fmtTs(ts) {
  var d = new Date(ts);
  if (isNaN(d.getTime())) return String(ts);
  function p(n) { return String(n).padStart(2, "0"); }
  return d.getFullYear() + "/" + p(d.getMonth() + 1) + "/" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
}

var replays = [];

function render() {
  var out = document.getElementById("out");
  if (!replays.length) { out.innerHTML = '<p class="empty">此檔沒有重播紀錄。</p>'; return; }
  var rows = replays.slice().sort(function (a, b) { return b.ts - a.ts; });
  var html = '<table><thead><tr><th>海域</th><th>難度</th><th>日期</th><th>rank</th><th>節點</th><th>操作</th></tr></thead><tbody>';
  rows.forEach(function (r, i) {
    var rankText = lastRank(r);
    var rc = rankClass(rankText);
    html += '<tr>'
      + '<td>' + esc(r.world) + '-' + esc(r.mapnum) + '</td>'
      + '<td class="diff">' + esc(Object.prototype.hasOwnProperty.call(DIFF, r.diff) ? DIFF[r.diff] : "—") + '</td>'
      + '<td>' + esc(fmtTs(r.ts)) + '</td>'
      + '<td class="rank' + (rc ? (' ' + rc) : '') + '">' + esc(rankText || "—") + '</td>'
      + '<td>' + (Array.isArray(r.battles) ? r.battles.length : 0) + '</td>'
      + '<td class="act">'
        + '<button data-copy="' + i + '">複製物件</button>'
        + '<button data-open="' + i + '">開啟重播頁 ↗</button>'
      + '</td></tr>';
  });
  html += '</tbody></table>';
  out.innerHTML = html;

  out.querySelectorAll("button[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () {
      var obj = toKc3(rows[+b.getAttribute("data-copy")]);
      navigator.clipboard.writeText(JSON.stringify(obj)).then(function () {
        var t = b.textContent; b.textContent = "已複製 ✓";
        setTimeout(function () { b.textContent = t; }, 1500);
      });
    });
  });
  out.querySelectorAll("button[data-open]").forEach(function (b) {
    b.addEventListener("click", function () {
      var obj = toKc3(rows[+b.getAttribute("data-open")]);
      delete obj.hq; // 交給外部網站的資料不含提督暱稱
      // battleplayer 原生 fromLZString hash（與官方 reader/lz-string.js 1.4.4 相同）。
      // 連合艦隊原始 JSON 經 encodeURIComponent 後常超過 30000，直接塞 hash 只會開空白頁。
      var url = BATTLEPLAYER + "#fromLZString=" + compressToEncodedURIComponent(JSON.stringify(obj));
      if (url.length < 30000) { window.open(url, "_blank", "noopener"); return; }
      // 先在使用者手勢內開頁，避免等待剪貼簿後被 popup blocker 擋下。
      window.open(BATTLEPLAYER, "_blank", "noopener");
      navigator.clipboard.writeText(JSON.stringify(obj)).then(function () {
        var t = b.textContent; b.textContent = "已複製，請貼入重播器 ✓";
        setTimeout(function () { b.textContent = t; }, 1800);
      });
    });
  });
}

document.getElementById("f").addEventListener("change", function (e) {
  var file = e.target.files && e.target.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var env = JSON.parse(reader.result);
      var raw = (env && env.tables && env.tables.replays) || (env && env.replays);
      // 外部檔不可信：只收物件列，battles 以外的欄位一律經 esc。
      replays = Array.isArray(raw) ? raw.filter(function (r) { return r && typeof r === "object"; }) : [];
      document.getElementById("st").textContent = "已載入 " + replays.length + " 場重播（" + file.name + "）。";
      render();
    } catch (err) {
      document.getElementById("st").textContent = "解析失敗：" + err;
    }
  };
  reader.readAsText(file);
});
</script>
</body>
</html>`;
}
