<p align="center">
  <img src="docs/banner.png" alt="POE2 Price Overlay — price check Path of Exile 2 items with Ctrl+C" width="100%">
</p>

<p align="center">
  <a href="../../releases/latest"><img alt="Download" src="https://img.shields.io/badge/download-latest%20release-e5b357?style=for-the-badge&labelColor=1a1612"></a>
  <img alt="macOS · Windows · Linux" src="https://img.shields.io/badge/macOS%20·%20Windows%20·%20Linux-1a1612?style=for-the-badge">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-1a1612?style=for-the-badge">
</p>

<p align="center"><b>English</b> · <a href="README.es.md">Español</a></p>

A small, fast price checker for **Path of Exile 2**. Hover an item in the game, press **Ctrl+C**, and a window shows up next to your cursor with the cheapest and median price on the official trade site. Untick an affix to see how much it is really worth.

- 🪶 **Tiny**: a 4 MB installer, built with [Tauri](https://tauri.app). It uses the system web view and does not bundle a whole browser.
- 🧭 **Stays out of your way**: always on top, it does not steal focus from the game, and your clipboard is restored after reading the item.
- 🌍 **English and Spanish**: the whole UI, the affixes and the listings. The game language is detected automatically.

## Download

Get the latest version from the **[Releases page](../../releases/latest)**:

| System | File |
|---|---|
| macOS, Apple Silicon (M1 and newer) | `…_aarch64.dmg` |
| macOS, Intel | `…_x64.dmg` |
| Windows 10 / 11 | `…_x64-setup.exe` (or `.msi`) |
| Linux | `.AppImage`, `.deb` or `.rpm` |

<details>
<summary><b>macOS says the app “can’t be opened” or “Apple could not verify it”</b></summary>

The app is free and is not signed with a paid Apple developer certificate, so macOS asks you to confirm the first time:

1. Drag **POE2 Price Overlay** into **Applications** and open it once. Close the warning.
2. Go to **System Settings › Privacy & Security**, scroll down and click **Open Anyway**.

If you prefer the Terminal, this removes the download flag:

```bash
xattr -dr com.apple.quarantine "/Applications/POE2 Price Overlay.app"
```
</details>

<details>
<summary><b>Windows shows “Windows protected your PC”</b></summary>

Click **More info › Run anyway**. SmartScreen warns about any app without a paid code-signing certificate. Windows 10 and 11 already include WebView2. If it is missing, the installer downloads it.
</details>

<details>
<summary><b>Linux</b></summary>

AppImage: `chmod +x POE2*.AppImage` and run it. The always-on-top window works on X11. On Wayland it depends on your compositor, and it usually works through XWayland.
</details>

## How to use it

1. Play in **windowed fullscreen** so the overlay can sit on top of the game.
2. Hover an item and press **Ctrl+C**. The app works out each affix's tier and whether it is a prefix or a suffix. **Ctrl+Alt+C** makes the game give them exactly.
3. The price appears right away. Untick or tick affixes, change the minimums and press **Search** (or Enter) to compare.

| Shortcut | What it does |
|---|---|
| `Ctrl+C` in game | Price check the item under the cursor |
| `Alt+Shift+P` | Show or hide the window |
| `Enter` / `Esc` | Search / hide |

## Features

<table>
<tr>
<td width="50%"><img src="docs/screenshots/compare.png" alt="Comparing searches"></td>
<td width="50%"><img src="docs/screenshots/currency.png" alt="Currency prices from poe.ninja"><br><br><img src="docs/screenshots/history.png" alt="History of checked items"></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/welcome.png" alt="Welcome screen"></td>
<td width="50%"><img src="docs/screenshots/settings.png" alt="Settings"></td>
</tr>
</table>

**The price, front and centre.** A big card shows the cheapest listing and the median of the 10 cheapest, a liquidity badge (how many listings there are) and a strip with how those 10 prices are spread out, so one lowball listing does not fool you.

**Gear (rings, weapons, armour…)**
- Every affix comes with a checkbox and an editable minimum. The default minimum can be the value −10 %, the tier floor or the exact value.
- **Tiers for every affix**, even with a plain Ctrl+C: the app works them out from the values with the PoE2 mod tables, tells prefixes from suffixes and shows the tier range on hover. When a value fits more than one reading (a double affix such as evasion + life, or rarity as prefix or suffix) the tier shows a “?” and lists every option. Listings show GGG's own tier for each affix.
- Pseudo totals you can filter on: elemental, chaos and total resistances, attributes, life, and empty prefixes or suffixes.
- Filters for exact base, item level, quality, sockets, corrupted state and online sellers.
- **Compare**: each search is kept with what changed (affixes added in green, removed in red), the number of listings, the cheapest and the median. Click a row to bring that selection back.

**Currency and stackables (orbs, runes, essences, soul cores…)**
- poe.ninja price per unit and for the whole stack.
- One click shows live offers from GGG's currency exchange.

**Everything in one currency.** Prices listed in other currencies are converted to exalted, divine or chaos orbs with poe.ninja rates.

**History.** Every item you check is saved with its prices, and you can export it to CSV (it opens fine in Excel).

### Settings

| Setting | Default | What it does |
|---|---|---|
| Language | your system's | English or Spanish |
| League | the current one | League to search in |
| Show prices in | Exalted Orb | Currency used for every price |
| Window position | Next to the cursor | Or “where I left it”. The size is always remembered |
| Search as soon as an item is copied | On | Turn it off to search only when you press Search |
| Take focus from the game | Off | The window appears without stealing focus and takes it when you click it |
| Restore the clipboard | On | After reading the item, the clipboard gets back what it had before |

## Is it allowed?

Yes. It works like the price checkers GGG already tolerates:
- It only reads the text the game itself puts in the clipboard when you press Ctrl+C. It does not read game memory, inject code or modify the client.
- It never sends keystrokes or actions to the game.
- It uses the public trade API and **respects GGG's rate limits**. It follows the server's real counters, shows how many searches you have left, warns you instead of searching when you are close to the limit, and serves identical searches from a 3-minute cache.
- In ⚙ you can add a contact to the User-Agent, as GGG asks of third-party tools.

## Build from source

You need [Node.js](https://nodejs.org) 20+ and [Rust](https://rustup.rs). On Linux you also need [Tauri's system dependencies](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm start          # run in development mode
npm run build      # installer for the current system, in src-tauri/target/release/bundle/
npm test           # unit tests (no network)
npm run smoke      # end-to-end test with the real app and API (uses 2–3 searches)
npm run preview    # UI with sample data in the browser, no Tauri or network needed
npm run assets     # regenerate icons, installer background, screenshots and banner (macOS + Chrome)
npm run tiers      # refresh the tier table (src/tiers-data.js) after a game patch
npm run check-tiers # compare calculated tiers with GGG's on real listings (a few API requests)
```

**Publishing a release:** push a tag such as `v0.4.0`. The [Release workflow](.github/workflows/release.yml) builds the installers for macOS (Apple Silicon and Intel), Windows and Linux and creates a draft release with all of them. Review it and click Publish.

| Path | What it does |
|---|---|
| `src-tauri/src/lib.rs` | Native side (Rust): overlay window, clipboard, shortcut, tray and positioning |
| `src-tauri/capabilities/` | What the window may do: only the trade sites, poe.ninja and its own data folder |
| `src/renderer/` | Interface (`app.js`), app logic (`backend.js`) and styles |
| `src/parser.js` | Turns the copied text into an item (header, properties, affixes and tier ranges) |
| `src/stats.js` | Matches each line with its trade stat ID and computes totals and free affixes |
| `src/query.js`, `src/trade.js` | Search queries and the trade API client with its rate limiter |
| `src/prices.js` | poe.ninja rates and currency conversion |
| `src/tiers.js`, `src/tiers-data.js` | Tier of each affix worked out from its value (table built by `npm run tiers` from [repoe-fork](https://repoe-fork.github.io/poe2/)) |
| `src/i18n.js` | All UI text in every language |

**Adding a language:** add an entry in `src/i18n.js` and its trade site in `SITES` (`src/trade.js`). `test/i18n.test.js` tells you if any text is missing.

## Known limitations

- The median uses the 10 cheapest listings.
- poe.ninja does not price everything (lineage gems, for example). Those prices stay in their original currency.
- No automatic updates yet. Check the Releases page for new versions.
- Spanish item headers (`Clase de objeto`, `Rareza`…) have not been tested with the real game client yet.

## License

[MIT](LICENSE). This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
