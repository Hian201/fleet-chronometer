# Changelog

Changes for each store release: Chrome Web Store, and Firefox Add-ons from 1.1.1.5. While a version is in store review, its changes collect under **Unreleased** and each update is published as a pre-release tag (`v<version>-rc.N`). When the store approves it, the section is renamed to the version and the final tag `v<version>` is created on the approved commit.

## [Unreleased] — 1.1.1.7

## [1.1.1.6] - 2027-01-02

### Highlights

**Firefox**
- When Firefox blocks the extension from reading the game site, the panel now says so and offers an Allow button, instead of staying idle with no explanation.

**Quests**
- Added the 2027 New Year limited quests: sorties `#801` to `#804`, the weekly exercise `#378` and the arsenal quest `#1174`, with titles, prerequisites, rewards and text in all three languages. The sorties and the exercise track progress, including the all-fast fleet of `#803` and the second ship of `#804`; `#1174` checks both ships, the gun and the materials you need to prepare.
- `#1173` (F145) also requires daily `#609`, and its text now says to set the flagship and torpedo before scrapping. `#1024` lists daily `#218` as a possible prerequisite.
- Corrected the text of `#361`: when claiming, only the Fleet 1 flagship must still have Emergency Repair Personnel in slots 1 and 2; the rest of the fleet may change. Repair Goddesses do not count.

**Maps**
- Normal Map Routes now cover regular drops only. Limited-time drops are no longer listed, as they change with each maintenance.

### Data compatibility

- No changes to the IndexedDB schema (v20) or the backup format (v18). Backups work in both directions between Chrome and Firefox.
- No permission changes on Chrome or Firefox.

## [1.1.1.5] - 2026-12-31

### Highlights

**Firefox**
- The extension is now also available on Firefox Add-ons, for desktop Firefox 140 or later. It cannot run in private windows. Data does not carry over between browsers by itself; move it with a full backup.
- Buttons that open an external tool (replay page, Sortie Simulator, Air Superiority Simulator, KanColleImgBuilder) ask for consent on Firefox before passing game data. In every browser, the replay page no longer receives your admiral name. The privacy policy lists what each button passes on.

**Backup and restore**
- Added Replace Local Data for moving between browsers or computers: it compares both sides first, warns when the backup is older or has fewer records, downloads a safety backup (`kanmusu-before-replace-*.json`) by default, and replaces everything in one step or not at all.
- The regular import is disabled, with a notice, when this browser already has data.
- The offline viewer (`viewer.html`) can be downloaded on its own, also in browsers that cannot save to a folder.

**Notifications**
- Expedition and docking notifications are restored after a browser restart or an extension update. Ones that came due while the browser was closed are sent once; missed morale notifications are skipped.

**Quests and maps**
- Added the 2026 year-end limited quests (exercise `#361`, sortie `#1024`, arsenal `#1121` / `#1146` / `#1147`) and the permanent arsenal quest `#1173` (F145), with titles, prerequisites, rewards and text in all three languages. `#361` and `#1024` track progress, and `#1173` checks the equipment and materials you need to prepare.
- Updated the 2026 Christmas quests: `#964` (2612B3) also requires daily `#226`, and `#962` (2612B1) counts boss A-rank or higher. The quests ended on 2026-12-27 and are marked as ended.
- Normal Map Routes no longer list the Christmas limited drops of 1-1 to 1-4, and now include Béarn at the 4-5 boss node.

**Fixes**
- Fixed a blank card in the panel's list of enemy fleets met at a node: drops imported from CSV carry no enemy data and are no longer counted as an enemy fleet.
- Fit to Window no longer sends its measuring message to DMM's own frame, which caused a script error on that page and could delay screenshots by 0.8 seconds.
- Imported and restored records are filtered before they are displayed, so a tampered file cannot add scripts or external content to the panel or HQ Overview.

### Data compatibility

- No changes to the IndexedDB schema (v20) or the backup format (v18). Backups work in both directions between Chrome and Firefox.
- No permission changes on Chrome.

## [1.1.1.4] - 2026-12-19

### Highlights

**Christmas 2026 update**
- Added the 2026 Christmas limited sortie quests and the Tokitsukaze Kai Ni sortie quest, including titles, prerequisites, rewards, progress tracking (boss S-rank provisional), and localized text in Traditional Chinese, English, and Japanese.
- Updated ship master names and remodel costs for the five new remodels (Tokitsukaze Kai Ni, I-58 Kai Shou, Arashi Kai Shuu, Hagikaze Kai Tei, Samidare Kai Ho) and filled in the missing remodel costs for the four November Kai Ni Tei / Kai Tei remodels (Yura, Sendai, Takanami, Aoba).
- Restored the Improved Kanhon Type Turbine requirement display (×2) for Yamato Kai → Yamato Kai Ni after the master data stopped listing that field (Yamato Kai Ni Juu → Kai Ni remains 0).
- Closed the 2026 Saury Festival season (`2026-12-18 11:00 JST`) and the eight ended limited-time quests (including Akizuki-class Exercise 2026); the Item Catch quest chain no longer highlights old quests as active or open after the season ends.
- Choosing a season in Item Catch fills the date filter with that season's start and known end; "All time" clears it.
- Updated Akashi's Improvement Arsenal schedule and costs: added three ★4-capped items (12.7cm Twin Gun Mount Model D Kai 3, Torpedo Squadron Skilled Lookouts, Type 0 Reconnaissance Seaplane Model 11B Kai (Night)) and helper entries for the four November Kai Ni Tei / Kai Tei remodels and I-58 Kai Shou; also marked Skilled Sonar Operator + Late Model Bow Torpedo (6 tubes) and 61cm Quadruple (Oxygen) Torpedo Mount Model 5 Kai 3 as ★4-capped and pending weekly schedule confirmation.
- Normal Map Routes now include the Xmas 2026 limited-time drops (boss nodes of 1-1 to 1-4 and 3-3), searchable by ship name.

**Akashi's Improvement Arsenal**
- The factory section has a new Upgrade Cost sub-tab: pick a target item and star level to see the steps and how many materials, screws, development materials and base items you are still short, based on the gear and materials you have. The pickers have quick filters, start groups and a target-star confirmation, and a short consumable item can be switched to crafting it yourself (one level deep).
- The Upgrade Schedule groups equipment by category and lets you pin items. Improvement caps show as ≤★N. The ship in Fleet 1's second slot is marked as the current helper in the panel and HQ Overview. Items whose copies are all at the cap sort to the end of their group, dimmed with a "Maxed" badge.

**Goals**
- Goals now lists equipment consumed by remodels (with minimum improvement stars, stock checks, priority allocation across goals, and a notice when enough are owned but some are locked or equipped), and adds a ship-type filter to the candidate table.

**Resource ledgers and factory records**
- Both resource ledgers count quest income from what you actually received (selected rewards included) and add an Items income column for item exchanges such as medals, present boxes and seasonal items. The special material ledger has a per-item breakdown and an en-route column, so resource-node pickups and map clear rewards no longer fall into Unattributed. Quest claims and exchanges before this version have no such record.
- Development and improvement costs come from the recipe instead of the change in your balance, so a remodel, repair or natural regeneration just before no longer leaks into the record. The panel's factory board shows the latest remodel, and HQ Overview's factory section has a Remodels sub-tab. The development log shows each attempt's own cost and has an Edit mode to correct a recipe or delete a development.

**Panel**
- Panel fleet rows (both single and combined fleets) now show per-slot equipment restrictions in the slot's hover tooltip.
- Panel fleet rows now read hangar expansion slot capacities (`api_onslot_max` and `api_req_kaisou/hangar_expand`) so full capacity, damage highlighting, and empty slot counts stay accurate, and show the added count (`+N`) in hover tooltips.
- The General tab shows each fleet's expedition code next to its fleet number.
- The Order tab's ship list has a loadout view: name, level and equipped gear for every ship carrying equipment.
- The panel, popup and HQ Overview are laid out for 100% browser zoom, so text and controls are larger at the default zoom.

**Drops**
- A drop counts as new whenever no ship of the same base form is in your fleet at the battle result, so ships you scrapped, fed or lost count as new again, and a second drop of the same ship in one sortie does not. The panel drop chip, the drop and sortie log filters and replay retention all use this rule.

**Chinese names**
- Traditional Chinese names of ships and equipment now use the standard character forms used in Taiwan (for example 戰鬭糧食 → 戰鬥糧食, 川内改 → 川內改).
- Every equipment item now has a Traditional Chinese name. Names with kana are translated where there is an established term (SK 雷達); codes such as カ号 and チハ are written in romaji, as in English (Ka號觀測機, Chi-Ha).
- Abyssal ships and Abyssal equipment show their Japanese names in Traditional Chinese.

**Other**
- CSV download, copy and import in HQ Overview toolbars are merged into one CSV menu that opens under its button.
- Expedition 43 recognizes escort carriers when checking the escort fleet composition.
- If processing one game response fails, capture carries on with the next ones, and the panel shows a dismissable notice of what was skipped. The backup section reports restore, reload and viewer failures separately.
- The drop, expedition and development logs load faster, and the sortie log no longer lays out every card at once when showing all.

### Data compatibility

- IndexedDB schema goes from v19 to v20: a new table for item exchanges, and quest claim rows keep the materials received and the rewards selected. Nothing is backfilled.
- Full backups go from v15 to v18: item exchanges and quest payout details (v16), pinned improvement items (v17) and the new-drop verdict on sortie rows (v18). Older backups still restore; earlier versions of the extension reject the new files instead of silently dropping data.
- Ship acquisition records are kept for ships still in your fleet, the first ship of each line and dates you entered yourself; records of ships you scrapped, fed or lost are removed at the next return to port.
- No permission changes.

## [1.1.1.3] - 2026-12-05

### Highlights

**Morale countdown**
- Using a fast repair bucket on a ship below 40 morale updates the fleet's morale countdown right away. The ship counts from 40 as of your last return to port, and the fleet still waits for its lowest-morale ship.
- When docking finishes, opening the docking screen shows it without returning to port: the ship has full HP and its morale counts from 40 from the finish time.
- The game raises morale every 3 minutes at fixed times. The panel now learns those times from your returns to port, so after a few returns the countdown can be up to about 3 minutes shorter. Until then it waits for the latest possible time, so it never shows morale as recovered before the game does.
- Morale notifications use the same timing as the panel. After a bucket, teammates keep the recovery they have already made instead of restarting from their morale at port, and fleets out on an expedition or sortie no longer get a 49 notification.

**Sortie panel**
- Battle details for land base squadrons, support fleets and friendly fleets: planes sent and lost, enemy planes shot down, damage to each enemy ship, criticals and sinks. Jet strikes and each support wave are listed separately. A friendly fleet whose roster is unknown still shows its total damage.
- When a combined-fleet night battle does not say which enemy fleet was hit, the panel says so and does not guess the remaining HP or the battle rank.
- Air state and engagement are colored in five tiers from best to worst, and the tooltips share one style and open from the keyboard.
- During a battle, each damaged ship's HP bar shows the HP lost in the current phase in gray, with a red −N next to its max HP. Bars keep their width when a battle starts, goes to night or ends.
- After moving to a new node and before you pick a formation, the battle area lists the enemy fleets you have met at that node before, from your sortie log. Event maps filter by difficulty and gauge phase. At a branch you choose, each candidate node is listed; the game's own enemy preview comes first when there is one.

**Battle predictions**
- Air raid and radar ambush nodes use the air raid rank rules, which look only at your own damage.
- Radar ambush nodes in a single fleet are recorded and shown like other battles, and cost 4% fuel and no ammo.
- Emergency Repair Personnel now revive a ship to 20% of its max HP (was 50%).
- Reaching the goal of 1-6 marks it cleared for the month and counts its ranking points right away.

**Event map node letters**
- Nodes revealed partway through an event show their letters, read from the game's own map data, instead of raw numbers.

**Normal Map Routes**
- Selecting a node lists its battle type, the air superiority and supremacy lines from the enemy air power, the LoS your fleet needs to reach it (and the random branch when reaching it is down to chance), the land base radius, base EXP, and the hard-to-get and limited-time drops. Air lines and LoS needs are also marked under the nodes, and the items the map's resource nodes give are listed under the legend.
- Boss route suggestions show the boss's air lines (and the highest one on the way) and the LoS each composition needs. When a suggested route can also go elsewhere, the card names the random branch.
- A search box finds where a ship drops or where an enemy appears, by name in any language. Click a node to jump to it.

**Search in any language**
- Ship and equipment searches match the Chinese, English and Japanese names and the Japanese reading, whatever the UI language: "yahagi", "やはぎ" and "矢矧" all find the same ship. Case, full- or half-width, hiragana or katakana, punctuation and romaji long vowels (Yuudachi or Yudachi) do not matter.
- Ship class filters also match the class's lead ship, so "あがの" finds the Agano class.
- Quest Flow search ignores punctuation and kana type, so a Japanese title pasted with brackets still matches. Expedition Log search matches the Japanese and English names and the in-game number (A1).
- Abyssal ships seen on normal maps have Chinese names; the class kana is kept (驅逐イ級).

**Ship class filter**
- The Order tab and All Ships can filter by ship class, with a search box and counts. All Ships can also show a Class column.
- Ro-500 counts as German. Verniy, Ro-500, I-504 and I-503 match both of their nations in nation filters.

**Quests**
- Progress tracking is more accurate for daily-reset and seasonal practice quests, quests that check your whole roster, and B138「羽黒」「神風」、出撃せよ！, which accepts either of its compositions.
- B135 近海哨戒を実施せよ！, B136 精鋭「二四駆逐隊」出撃せよ！ and B138 are one-time quests.
- Daily-reset quests show the same status on the panel and in HQ Overview. A quest completed before the reset is labeled as completed earlier until the game reports on it again.
- C16 給糧艦「伊良湖」の支援 counts a Combat Ration in an unlocked expansion slot, and F144【雷装強化工廠任務】夜戦突撃装備の強化【I】 shows what to prepare.
- 2611F2 超秋刀魚祭り【局戦震電持ち専用】特別拡張任務 opens only after 2611F1 秋刀魚祭り【拡張任務】新秋刀魚を美味しく料理！ and 2611B3 秋刀魚漁：どんな逆境でも、大漁にしてみせます！.

**Other**
- Construction Log shows a build and its instant completion as one row.
- Material colors match the in-game icons across the resource chart, the build and development logs, and the panel supply bars.
- HQ Overview loads each section only when you open it. If the extension was updated while the page was open, it reloads itself once.

### Data compatibility

- IndexedDB schema goes from v18 to v19: a new table for node letters read from the game's map data. It is not included in backups, and nothing is backfilled.
- Sortie log rows can carry the enemy formation and gauge number. The backup format version is unchanged.
- No permission changes.

## [1.1.1.2] - 2026-11-25

### Highlights

**Saury Festival 2026**
- **Item Drops** now opens on this season's saury with a progress bar for the fish you still need, a **Fishing Grounds Status** table on the left and the season's **Quest chain & exchanges** on the right.
- The quest chain lists the holding quests, the weekly practice quest and the factory quests in the order you should do them, with their status from Quest Navigator, and warns you not to spend saury before the 27-fish quest is done (holding quests only check how many you have).
- Factory quests and limited exchanges are ticked to **Count** toward the total; untick the ones you have already exchanged or will skip. Steps finished in game are marked **Done**, unticked ones **Skipped**, and the step count does not treat skipped steps as done.
- The total is the most you need to hold at once or the fish you will spend, whichever is larger: 69 for everything this season, 55 without Kabayaki.
- The grounds table counts only battles at this season's likely points (maps with seasonal music, last year's points, and 7-4). Catches elsewhere still count and are tagged **Outside**. Reference grounds you have not visited yet are listed under the table.
- A collapsible **Fishing tips** block lists gear and ships that help, the depth charge caution, and what the canned saury from Kabayaki is used for.
- All seven saury-season quests are in Quest Navigator with translations, prerequisites and rewards; the two weekly practice quests track their progress.

**Anchorage repair timer**
- The anchorage repair timer is now one timer for the whole account, as in the game. Changing a fleet whose flagship is a repair ship, or sending a fleet with a repair ship on an expedition, restarts it; sorties do not. When HP turns out to have been repaired at port, the timer is corrected to that moment.
- After 20 minutes the repair keeps going until the ships are full. Each fleet in the anchorage group shows the HP you get by returning to port now and the time until every ship in range is fully repaired; the countdown sits once in the column header.
- Repaired HP is counted in whole minutes, as in the game.

**Expedition planning in phases**
- The expedition planner can now suggest rotating two or three sets of expeditions instead of one fixed set, when that fills every chosen resource noticeably sooner (or leaves more by the stockpile deadline). With daily spending across four or five resources, this often saves weeks, or makes a goal reachable that a single set never reaches. When the gain is small, it keeps suggesting one set so you don't swap fleets for little.
- The plan page now starts with **Send these now**: the expeditions for your 2nd–4th fleets, the current phase, and the condition for moving to the next one (for example, when steel reaches 166K). Below it, **Overall plan** lists every phase by fleet, with changes from the previous phase in bold.
- The plan remembers its route: after you reach a phase's target, reopening the page continues with the next phase. It only reroutes when a new route is clearly better, or when you change the settings. It also prefers to keep the expeditions your fleets are already running.

**Monthly ranking points (regular, EO and quests)**
- HQ Overview has a new **Ranking points** section showing your observed points this month (regular points from HQ experience, cleared EO maps, and quest rewards recorded in the quest catalog), today's gain, and a countdown to the next ranking update (on the last day of the month, separate close countdowns for regular/EO points at 22:00 JST and quest points at 14:00 JST). Quests with choice rewards (such as B170) show a range.
- The section also lists all 9 EO maps with their cleared status for the month and the quest points counted so far.
- Viewing the in-game ranking records your own score and any 5th/20th/100th/500th place on that page. The monthly estimate is then calibrated to your ranking score, which includes carry-over points, and points earned since that round are added on top. Before your first ranking score of the month, carry-over points are not included.
- Pick a **Target** (5th, 20th, 100th, 500th or a custom score) to see the gap at the last published round and the estimated gap now; the panel tray shows the same. The **Cutoff log** keeps every recorded line and lets you add other ranks yourself.
- **Monthly reconciliation** lists up to 12 months with the estimated total and your last published rank. You can record the final result once the month has closed.
- EO points come from the battle that clears the map, so EO maps missing from the built-in table also count.
- Tick **Show monthly points in panel header** in that section to replace the admiral name in the panel header with your short **Pts** total. Clicking the number opens the details in place of the info area, so your fleet and heavy-damage warnings stay visible; it closes by itself when a sortie starts, at each node and at each battle.
- Experience is only recorded from this version on. For the month you install it, the monthly start is unknown, so the section shows the points earned since recording began instead of a monthly total.

**Map gauges**
- Gauge clears are judged when the battle result arrives, so a cleared segment is marked right after the battle. Gauge values worked out after a battle show ≈ until the game sends the real value.
- Transport gauges show a TP tag.

**Other**
- Expedition requirements update as soon as you change equipment.
- Monthly expeditions you have already succeeded at this cycle count as completed on Unlocks, even before the in-game list refreshes, and open the monthly expeditions they unlock.
- Exports to the air power simulator include support fleets and land base squadrons with their current plane counts.
- Yura Kai Ni Tei, Sendai Kai Ni Tei, Takanami Kai Ni Tei and Aoba Kai Tei are recognized, and the Today improvement list follows the latest schedule.
- The General tab is redrawn when you switch back to it, so fleet groups are not stale after events that arrived on another tab.
- Resource icons on the expedition plan page reload once if they fail to load.

### Data compatibility

- IndexedDB schema goes from v17 to v18: two new tables for ranking scores and your monthly final results. Existing data is untouched and nothing is backfilled.
- The backup format goes from v12 to v15 to carry HQ experience at each return to port, the battle-time gauge facts on each sortie, the two ranking tables and your ranking target. Backups made by earlier versions still import. A v15 backup cannot be imported by an earlier version of the extension.
- No permission changes.

## [1.1.1.1] - 2026-11-20

### Highlights

**Sortie cost estimate**
- Each sortie in the Sortie Log now has a collapsed **Sortie cost estimate** block. Its summary shows the net cost of that run.
- The bill is what the run left to pay: resupply, plane replenishment (5 bauxite per plane) and repairs, taken from the ships' state at sortie start and on returning to port. Supplying or repairing later, or sending other ships out first, does not change it.
- En-route change is how much the stockpile moved during the sortie (resource nodes, land base sorties). Net cost is the bill minus that change. If resources changed before the sortie in ways the extension cannot track (quest rewards, scrapping, docking and so on since the last port visit), the en-route change is shown as unknown and the net cost counts only the bill.
- Support fleets sent to the same area get their own line, calculated from the support expedition consumption rules plus planes shot down. Land base resupply and instant repairs used afterwards are listed separately as well.
- Married ships make the fuel and ammo figures approximate; these are marked as estimates. Repairs healed for free by anchorage repair, or ships scrapped before repair, still count in the bill.
- A new **Cost by map** summary averages the net cost per run, per boss reach and per boss S rank, splits event maps by difficulty, can be limited to the last 7, 30 or 90 days, and shows how many more runs your current stock covers.
- Costs are recorded from this version on; earlier sorties have none.

**Discrete-material ledger**
- The resource log has a collapsible ledger for improvement materials, development materials, instant repairs and instant construction over the selected period: opening + income − spending + unattributed = closing.
- Income comes from quest rewards (fixed rewards only) and expeditions; spending from development, construction, improvement, instant construction, docking and remodels. Differences that match no record stay in "unattributed".
- Instant repairs, instant construction and development materials brought back by expeditions are now recorded. Earlier expedition records cannot be filled in.
- The panel deducts an instant repair as soon as it is used at a dock.

**Quest Navigator**
- A recurring quest last seen completed in an earlier cycle is now labelled "observed last cycle" in a neutral colour instead of "observed complete".

**Panel**
- Opening the in-game quest screen now switches the panel to the Quests page. Returning to port from the quest screen switches it back to the Harbor page.
- When you are not on a sortie, the Sortie tab now shows this round's practice opponents: which group they were drawn from, how many battles are left, when the list resets, and the result against each opponent. Opening Practice in game switches the panel to it. The map gauge list that used to appear there is gone; gauges still show in the header during a sortie.
- During a practice battle the header shows the opponent and this round's results. After the day battle, the bottom-right box shows what the next rank and S still need in the night battle, assuming your fleet takes no more damage.
- A small brass dot on a tab marks unused capacity before you log off: idle fleets on Expeditions, empty docks with ships waiting on Repairs, completed but unclaimed quests that the 05:00 reset will clear on Quests, and practice battles left this round on Sortie. Hover over the dot for the count.

**Wording**
- Explanations, tooltips and import errors now refer to what the extension reads as "game data" or "responses".

**Item drops and the Saury Festival**
- Sortie results now record dropped items. The panel's drop box lists them with your current count, next to any dropped ship, and the Sortie Log shows them per node, per sortie and in the battle log. Sorties recorded before this version have no item data.
- The Drop Log has new **Ship Drops** and **Item Drops** sub-tabs. Item Drops counts catches by area, map and node during each Saury Festival season, keeping battles with unknown results apart, and shows recent counts and the streak since the last catch.
- Maps set not to be recorded can still count towards item statistics with the new **Still count item drops** option. Those battles feed only Item Drops; they get no replay, sortie log entry or sortie cost.
- You can set your own reminder: when one area yields N items within the last X hours, the panel sends one notification. There are no default thresholds.
- During the Saury Festival, the fleet summary reminds you when a fleet carries depth charges. Click the reminder to turn it off for the season.

**Factory and improvements**
- The panel's Factory tab has a new **Today** improvement page: what you can improve today and which ship to use as the second ship. The list changes at 00:00 Japan time.
- In HQ Overview, Construction, Development and Improvement are merged into one **Factory** section with three sub-tabs. Old bookmarks still open the right page.
- Equipment search matches Traditional Chinese, Japanese and English names.

**Goals and stockpile**
- Remodel goals now estimate when each missing material will be ready, from the last four weeks of income, as a range between the slowest and fastest week.
- New **Stockpile** goal: every resource to its cap, with an optional deadline. It shows how many days each resource needs to reach the cap and what you will have by the deadline, and marks resources that will cap early.
- The Ship roster has a goal column that links to Goals for that ship.

**Expeditions**
- The Expeditions section is split into Log, Plan and Unlocks sub-tabs.
- Plan suggests three expeditions to run together so that the scarcest of the resources you select is as high as possible by your deadline, or so that everything fills fastest if there is no deadline. You can say how long you will be away, and only expeditions currently available to you are suggested.
- Monthly expeditions are listed separately with this cycle's deadline and whether you have completed them this cycle. Unlocks shows the monthly unlock path and which regular expeditions are open.
- Records of monthly and combat expeditions keep each ship's equipment. Expeditions are shown by their in-game number, and reward items use icons with counts.

**Resource log**
- Fuel, ammo, steel and bauxite get the same kind of ledger as the discrete materials: opening + natural regeneration + income + en-route change − spending + unattributed = closing. Natural regeneration and sortie spending are estimates.
- Warnings appear when a resource is above the natural regeneration cap or at the stockpile cap.

**Other**
- The Ship roster can show how much modernization each stat has left, and has a night battle power column.
- Quest Navigator can filter quests by release year and sort them from oldest to newest, and tells you which page of the in-game quest list to look at.
- The Nozaki ration timer is now one timer for the whole account, as in the game, and the anchorage group shows how many rations have built up.
- The theater mode toolbar follows language changes without reloading the game.
- Practice night battles now update HP in the panel.
- Fixes from a full code review covering data integrity, battle display and UI.

### Data compatibility

- IndexedDB schema goes from v15 to v17: one new table for docking and remodel material use, one for sortie costs. Existing data is untouched and nothing is backfilled.
- The backup format goes from v9 to v12 to carry both tables, item drops and the stockpile goal. Backups made by earlier versions still import. A v12 backup cannot be imported by an earlier version of the extension.
- No permission changes.

## [1.1.1.0] - 2026-11-11

### Highlights

**Faster live panel updates**
- The panel now reflects game actions much sooner. In a typical 10-minute session (port, resupply, refit, factory, quests, docking, expeditions, sorties), the time from the game receiving a response to the panel being ready to draw dropped from a median of 229 ms to 34 ms, and the 95th percentile from 792 ms to 153 ms.
- Capture still only observes responses the game has already received. Nothing is sent to the game server, and the work done in the game page stays under 1 ms per response.
- After a click or key press, capture now waits one frame instead of 750 ms. Responses under 512K characters are handed over on the next task; larger ones, such as the login master data, still wait for idle time.

**Pop-out window**
- New popup menu item **Pop-out Window** moves the game tab into a window that shows only the game. The tab is moved, not reloaded, so the game keeps running.
- ✕ or Esc moves the tab back to its original position. If the original window was closed, the tab opens in a new regular window instead.
- After you resize the pop-out window, it snaps to the game's aspect ratio.
- **Fit to Window** is still available. DevTools can only be docked in a regular window, so use Fit to Window if you need DevTools in the same window.
- Closing the pop-out window directly closes the game tab. A hint is shown when the window opens.
- Fit to Window and the pop-out window no longer cut off part of the game when the original page was scrolled. The page scroll position is restored when you leave.

**Less footprint in the game page**
- Captured responses are now passed inside the extension through a private message channel instead of being broadcast on the game page.
- **Mute Game** now only mutes the game tab and no longer modifies audio objects inside the game page. What you hear is unchanged.
- The capture script no longer leaves a global variable in the game page.
- Store builds no longer leave debug variables in the game page or print captured responses to its console.
- The service worker console no longer prints notification and timer schedules.

**Capture failure notice**
- If the game is communicating but the extension is not capturing any of it (for example after a game update changes how it talks to the server), the panel now shows an error notice instead of silently recording nothing. It suggests reloading the game tab, and the tooltip explains the likely cause.
- Detection only reads request timings the browser has already recorded. It does not wrap or delay any network API, and it does not report anything while the game sits on the title screen.

**Anchorage repair and provisioning for every fleet**
- Repair ships (Akashi / Asahi Kai) and Nozaki can be in any fleet, including several fleets at once. The fleet buttons now mark every fleet where anchorage repair or provisioning is active: an icon when only one is active (crane for repair, a new ice-cream icon for provisioning), stacked "AR / AO" when both are. Hover shows the ship count.
- A new **Upkeep** group appears in the Harbor view, next to Expeditions / Repairs / Construction, only while at least one fleet is repairing or provisioning. Each fleet gets one row with ship counts and estimated countdowns to the next repair and provisioning tick.
- Clicking the button of such a fleet opens the Upkeep group, except during a sortie or while Fleet Photo is open.
- The status line above the ships keeps only the morale countdown and "On Expedition".

**Morale recovery with Nozaki provisioning**
- The morale countdown above the ships now reads like "Morale 49 10:49 › 54 25:49". A small framed 49 or 54 marks the target and the time follows it. The 54 part appears while Nozaki is provisioning and shows when the lowest-morale ship she restores reaches 54, the provisioning cap. Both parts only appear while a ship in the fleet is below 49.
- Upkeep group headers label the countdowns "next", because they count down to the next repair or provisioning tick, not to a morale value.
- A fleet with active provisioning gets one notification when the ships Nozaki restores reach 54, instead of the notification at 49. Notifications err late rather than early, by up to one 15-minute tick.
- Using a fast repair bucket reschedules morale notifications, so a ship that just left the dock is counted as one Nozaki restores and the 54 notification no longer fires before it gets there.

**Damaged ships in Repairs**
- The Repairs group in the Harbor view has a **Docks / Damaged** toggle. Docks lists every dock slot with its countdown, plus empty and locked slots. Damaged lists every ship below full HP that is not already docked, with fleet number, HP bar, HP, damage state and the repair time the game reports.
- The list follows the game's default damage order on the docking screen: lowest HP ratio first, and ships with the same ratio in the game's own list order.
- Ships on expedition are listed but dimmed, as in the game. Ships in an active sortie show the repair time as pending until they return to port, because the game only refreshes it there.
- Entering the docking screen in the game switches the panel to Repairs and shows the dock slots. Opening Repairs in the panel also starts on the dock slots.

**Item counts after using items**
- Item counts now drop as soon as you use an item that costs one per use: marriage papers and ring, reinforcement expansion, dock keys (preset slots, construction and repair docks), emergency repair material, construction corps (base expansion and maintenance level), special aviation rations, pumpkins for luck modernization, and Mamiya / Irako. Before, they stayed at the login value because the game does not resend the item list after these actions.
- Equipment received from item exchanges appears in the equipment list right away instead of after the next login.

**Quarterly and yearly quest cycles**
- The top of the Quest Navigator shows the current quarterly cycle (quarterly quests reset on Mar, Jun, Sep and Dec 1) and the next yearly reset, with how many yearly quests reset then and how many of them you have completed this cycle. Click it to list those quests.
- Each yearly quest resets in its own month. Its header shows its current cycle, for example "Yearly 2026/09/01 – 2027/09/01", with exact times in the tooltip. Catalog rows show the reset month, and **More filters** has a new **Yearly reset** filter.
- Reset months come from the game's quest list when you open it, so new yearly quests and changed months are picked up without an update.
- Yearly quests you completed this cycle now count as done for this cycle, like daily to quarterly quests.

**Seasonal quests**
- The Quest Navigator now shows the Halloween 2026 quests as running from the 10/14 update to the 11/11 maintenance.
- When a time-limited quest that has ended comes back under the same quest number, it is treated as a new quest even if its title is unchanged, so last year's rewards, translations and unlock links are not shown for it.
- Added the 11/11 quests "Akizuki-class Exercise Mission 2026" and "Saury Festival Preparation Exercises!" (both with progress tracking) and "Strengthening Night Assault Equipment [I]", including rewards and translations.
- Line breaks in the game's quest descriptions now display as line breaks in the Quest Navigator instead of a literal "<br>".
- The Quest Navigator keeps showing the game's own title and description for quests you have seen, even after they leave the quest list or after restoring a backup. Backups now carry this text; older backups still restore.

**Layout fixes**
- In English, the combined-fleet button now shows CTF / STF / TCF, with the full name in the tooltip. The full name wrapped to two lines and pushed the seventh ship past the panel's layout target.
- Side-by-side columns are easier to tell apart: the Upkeep columns have a divider, and expedition conditions, the two-column item list (Traditional Chinese) and the resource log tooltip have wider column gaps.

**Equipment reference**
- XF6F-6 improvement bonuses for US carriers (Lexington, Yorktown, Essex, Independence, Casablanca and Ranger classes): ★1 evasion +1, ★2 anti-air +1, ★3 firepower +1, ★4 and above accuracy +1.

**Remodel goals**
- New **Goals** section in the HQ overview. Pick a ship and the form you want it to reach; the section lists the levels and experience still needed and what the remodels consume, next to what you currently hold.
- Stock is handed out in the order you rank your goals, so a later goal only sees what earlier ones leave. Use the arrows to reorder.
- Amounts the game does not provide in its data (development materials, instant construction materials and a few others) are marked as estimates. Check the in-game remodel screen before committing.
- Items the extension has not seen yet show as unknown instead of 0.
- Goals are stored in the database and travel with backups.

**Developer tools**
- Developer builds have a capture latency report in the panel's Activity tab. It is off in store builds, is kept in memory only, and is never written to the database.

### Data compatibility

- IndexedDB schema goes from v14 to v15: one new table for goals. Existing data is untouched.
- The backup format goes from v8 to v9 to carry goals. Backups made by earlier versions still import. A v9 backup cannot be imported by an earlier version of the extension.
- Quest list observations in backups gain optional title and description fields. Older backups still import; earlier versions of the extension ignore the new fields.
- No permission changes.
