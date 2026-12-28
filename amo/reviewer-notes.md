# Notes for reviewers

Paste the text below into “Notes for Reviewers” when submitting. The files it
mentions are inside the source package.

## What it does

Fleet Chronometer is a passive companion for the browser game KanColle. It reads
the responses the game page already receives and shows fleets, timers and battle
history in the extension's own pages. It never sends, changes, delays or repeats
game requests, and it does not automate the game. There is no backend.

## Testing without a game account

The game needs a DMM account and is region-dependent, so a demo backup is
included. It contains fictional account details and no personal data.

1. Install the extension in a clean profile.
2. Open the toolbar popup and open the overview page.
3. Go to “Backup & Restore”, choose “Import Backup (.json)” and select
   `amo/demo-backup.json` from the source package.
4. “Fleet Overview” now shows four fleets, and the sortie log shows three
   sorties with battle details.

Live capture, timers, screenshots and “Fit to Window” need the real game page
and cannot be tried with the demo data.

## Data transmission

Nothing is sent in the background. The manifest declares `required: ["none"]`
and `optional: ["websiteContent"]`.

The optional type covers four buttons that open an external tool in a new tab
with game data in the URL fragment: Open replay page, Open Sortie Simulator,
Open Air Superiority Simulator and Open KanColleImgBuilder. Firefox asks for
consent on the first click; if it is declined, nothing is opened. The admiral
name is not included. Code: `entrypoints/overview/external-tool.ts`.

To test: with the demo data loaded, open a sortie, use its replay menu and click
“Open replay page”, then decline or allow the prompt.

Game credentials (`api_token`, `api_verno`) are removed before anything is
queued or stored. Private windows are disabled with `incognito: "not_allowed"`.

## Build

See “Firefox package” in `README.md`. Node.js 26, then `npm ci` and
`npm run build-for-amo`. Output: `.output/firefox-mv3`.

## HTML insertion

The extension pages build their UI from HTML templates. Text from game responses
and imported files is escaped with `esc()`. The panel and overview insert the
result only through `utils/safe-html.ts`, which parses it with `DOMParser` and
removes scripts, event handler attributes, frames, unsafe links and remote
images. `tests/safe-html.test.ts` covers this. The two exceptions are a fixed
template in `entrypoints/theater.content.ts` and the downloadable offline viewer
(`entrypoints/overview/viewer-html.ts`), which escapes its own values. No remote
code is loaded, and there is no `eval`.

## Linter warnings

The Android warning can be ignored: the add-on is for desktop only.

## Third-party libraries

- Dexie: https://github.com/dexie/Dexie.js
- lzma (LZMA-JS): https://github.com/LZMA-JS/LZMA-JS
