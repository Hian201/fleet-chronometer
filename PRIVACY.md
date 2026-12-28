# Privacy Policy — Fleet Chronometer

**Last updated:** 2026-12-28

This privacy policy applies to the **Fleet Chronometer** browser extension
(「航海鐘」／「クロノメーター」), a fan-made companion for KanColle
(艦隊これくしょん -艦これ-).

Contact for privacy questions: use the contact email on the store listing you
installed the extension from (Chrome Web Store or Firefox Add-ons).

---

## Summary

- The extension **does not upload** your data to any server operated by us.
- There is **no backend** and **no analytics / advertising / crash-reporting
  service** built into the extension.
- Game account credentials (`api_token`) are **stripped and never stored**.
- Data stays in **your browser’s local storage** (IndexedDB) on your device,
  unless **you** export a file or click a button that opens an external tool
  with your game data (see “External tools you open yourself”).

---

## What the extension does

Fleet Chronometer is a **passive** local tool. It observes network responses
that the KanColle game client already requests and receives in your browser,
then derives a local operational picture (fleets, expeditions, docking, battle
estimates, history views, and similar features).

It does **not**:

- log into the game for you;
- replay, modify, or send game API requests on your behalf;
- automate gameplay;
- transmit your game data to a remote service we operate;
- send game data anywhere in the background.

---

## Data the extension processes locally

Depending on which game screens you visit while the extension is installed and
active, the extension may process, in your browser only:

| Category | Examples | Stored locally? |
|----------|----------|-----------------|
| Game API payloads (after sanitization) | Fleet composition, ship/equipment state, expedition/dock timers, battle results, map progress, materials | Yes — as event logs and derived records in IndexedDB |
| Account credentials in requests | `api_token`, `api_verno` | **No** — removed in the bridge layer before persistence or internal messaging |
| UI preferences | Language, theme, some view settings | Yes — typically `localStorage` on extension pages |
| Optional feature state | e.g. mute preference, Fit to Window zoom on the game page | Local only (`IndexedDB` meta and/or the game page’s `localStorage`) |
| Backups you export | JSON / HTML files you choose to save | Only if **you** write them to a folder (e.g. via the File System Access API). Those files are under **your** control (local disk, your cloud sync folder, etc.) |

We do not receive copies of the above unless you separately send them to us
(for example by attaching a file in a bug report).

---

## External tools you open yourself

Some buttons open a third-party website in a new tab and place game data in the
part of the address after `#`. Browsers do not send that part to the web server,
but the page itself can read it. This happens only when **you** click the
button.

| Button | Website | Data in the address |
|--------|---------|---------------------|
| Open replay page | `kc3kai.github.io` | The selected sortie: map, time, ships, levels, equipment, HP and battle data. Your admiral name is not included. |
| Open Sortie Simulator | `kc3kai.github.io` | The selected sortie’s fleet, equipment, map and enemy settings |
| Open Air Superiority Simulator | `noro6.github.io` | Headquarters level, the fleets and land bases you select, and for a sortie its map and enemy fleets |
| Open KanColleImgBuilder | `kancolleimgbuilder.web.app` | Headquarters level and the fleets and land bases you select |

- If the data is too long for an address, the tool opens without data and the
  extension copies the data to your clipboard or downloads it as a file. You
  decide whether to paste or import it.
- **Firefox** asks for your consent the first time you use one of these buttons.
  If you decline, nothing is opened or sent. You can withdraw consent at any
  time in `about:addons`. All other features keep working without it.
- The offline viewer file (`viewer.html`) that you can download has its own
  “open replay page” button, which works the same way. It is a separate file
  outside the extension, so Firefox’s consent setting does not apply to it.
- Links without game data, such as the improvement-arsenal reference page, only
  open the website.

What those websites do with the data is governed by their own policies.

---

## Permissions (why they exist)

Install-time permissions are limited to what the features need:

- **alarms** / **notifications** — remind you before expedition or docking
  timers complete (local notifications).
- **scripting** — inject optional page scripts (e.g. Fit to Window) after you
  grant site access.
- **activeTab** — take a screenshot of the current tab when **you** use the
  capture action (temporary access to that tab).
- **tabs** — mute/unmute the game tab when **you** toggle mute.

**Game page:** the extension reads responses on the KanColle game server pages
(`*.kancolle-server.com`). Firefox lists this site during installation, and you
can turn it off in `about:addons`; the extension then stops recording.

**No other site access is requested at install.** Access to the DMM game page
(Fit to Window and related page features) is requested only via
**optional** host permissions when you click the relevant control — never
automatically on install.

---

## Network behavior

- The extension does **not** phone home.
- It does **not** upload events, fleets, screenshots, or backups to our servers
  (there are none).
- Buttons that open an external tool pass data to that website only when you
  click them, as described above.
- Optional features that talk to **your** machine only (e.g. writing a backup
  file you selected) do not transmit that file to us.
- If you use a third-party sync folder (for example Google Drive Desktop) for
  backups, that sync is governed by **that provider’s** privacy policy, not
  ours.

The browser may still perform its own update checks for the extension package
through the store you installed it from; that is outside this extension’s code.

---

## Data retention and deletion

- Local data remains until you clear the extension’s storage, remove the
  extension, or delete records using in-extension tools (for example backup
  restore rules, pruning, or clearing browser data for the extension).
- In Firefox the extension is not available in private windows, so nothing from
  a private session is stored.
- Uninstalling the extension removes its extension storage from the browser
  (subject to normal browser behavior).
- Exported backup files on disk are not deleted by uninstall; delete them
  yourself if you no longer want them.

---

## Children

The extension is not directed at children. Do not use it if you are not
allowed to use KanColle or the extension store under applicable rules.

---

## Changes to this policy

We may update this policy when the extension’s data practices change. The
“Last updated” date at the top will be revised. Material changes that affect
store disclosures will be reflected in the listings as required.

---

## Unofficial status

Fleet Chronometer is an unofficial fan project. It is not affiliated with,
endorsed by, or sponsored by DMM.com or Kadokawa Games. KanColle and all game
assets belong to their respective owners.

---

## 繁體中文摘要

- **不上傳**：沒有我們營運的後端；擴充不會把資料送到我們的伺服器。
- **被動擷取**：只觀察遊戲自己的流量，不重放、不修改、不代發請求。
- **token 不落地**：`api_token` 在存檔前剔除，永不保存。
- **資料在本機**：存在瀏覽器 IndexedDB／本機偏好設定；只有你主動匯出備份時，檔案才會寫到你指定的資料夾。
- **外部工具由你決定**：重播、出擊模擬器、制空計算與編成圖按鈕，會在你點擊時把該次的艦隊與戰鬥資料放進網址，交給第三方網站，不含提督暱稱。Firefox 第一次使用時會先徵求同意，可隨時在附加元件管理員撤回。
- **權限精簡**：安裝時不要求網站存取權；「視窗適應」等功能在你按下按鈕時才請求 DMM 遊戲頁權限。

完整條款以英文正文為準。

---

## 日本語要約

- **アップロードなし**：運営側のサーバーはなく、拡張機能がこちらへデータを送信することはありません。
- **受動的な観測のみ**：ゲーム自身の通信を観測するだけで、再送・改変・代理送信は行いません。
- **トークンは保存しません**：`api_token` は保存前に除去されます。
- **データは端末内**：ブラウザの IndexedDB 等に保存。バックアップは、あなたが選んだフォルダへ書き出す場合のみです。
- **外部ツールは操作時のみ**：リプレイ、出撃シミュレータ、制空計算、編成画像のボタンを押したときだけ、対象の艦隊・戦闘データを URL に入れて外部サイトへ渡します。提督名は含みません。Firefox では初回に同意を確認し、アドオンマネージャーでいつでも取り消せます。
- **権限は最小限**：インストール時にサイト権限は要求しません。「ウィンドウ適応」等はボタン操作時のみ DMM ページへのアクセスを要求します。

詳細は上記英文本文に従ってください。
