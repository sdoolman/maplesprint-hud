<div align="center">

# ⚡ MapleSprint HUD

**Real-time EXP/hr, Studio Sprint Timeline, Drop Hunter, Build Simulator, and Vault Portfolio for MapleStory Classic World**  
*Zero drivers · Zero OCR · Safe single-IP tunnel · Open-source local relay · Pluggable codec*

[![Live HUD](https://img.shields.io/badge/Live_HUD-Open_App-2ea44f?style=for-the-badge&logo=githubpages&logoColor=white)](https://sdoolman.github.io/maplesprint-hud/)
[![CI & Releases](https://img.shields.io/github/actions/workflow/status/sdoolman/maplesprint-hud/ci.yml?style=for-the-badge&label=Build)](https://github.com/sdoolman/maplesprint-hud/actions)
[![Latest Release](https://img.shields.io/github/v/release/sdoolman/maplesprint-hud?style=for-the-badge&color=blue)](https://github.com/sdoolman/maplesprint-hud/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](LICENSE)

</div>

---

## ✨ How It Works

Your game traffic stays on your own residential IP through WireGuard, while a slim, 100% open-source local relay mirrors a read-only copy to your browser HUD:

```text
  🎮 Gaming PC ──(WireGuard)──▶ 🌐 Local Endpoint ──▶ 🍁 Game Servers
                                       │               (100% your home IP)
                                 (mirrors copy)
                                       ▼
                              📱 Browser / Phone HUD ◀──(./codec.mjs or custom ?codec=)
```

- **Nothing touches the game:** No memory reading, no screen capture, no window hooks, and no custom kernel drivers on your PC.
- **100% Open-Source & Slim Relay:** The local endpoint executable only relays raw TCP segments over localhost (`127.0.0.1:47821`, configurable via `--http`) with ephemeral RAM-only WireGuard keys and zero UAC or Windows Firewall popups.
- **Browser-Independent Game Stability:** Closing or refreshing the HUD tab never interrupts or lags your game connection.

---

## 🚀 Quick Start (3 Minutes)

### 1️⃣ Start the Local Endpoint
Download **`maplesprint-endpoint-windows-amd64.zip`** from [**Releases**](https://github.com/sdoolman/maplesprint-hud/releases), extract, and double-click **`maplesprint-endpoint-windows-amd64.exe`**:

- Launches silently in the **Windows System Tray** (bottom-right taskbar icon) with zero console windows.
- Automatically opens [**sdoolman.github.io/maplesprint-hud**](https://sdoolman.github.io/maplesprint-hud/) in your browser (right-click the tray icon for **Open HUD**, **Open Relay Log**, or **Quit**).
- If port `47821` is occupied, start the relay with `--http 127.0.0.1:<port>` and update the Local Endpoint URL in **`⚙ Setup`**.

---

### 2️⃣ Connect WireGuard (Windows)
1. Open [**sdoolman.github.io/maplesprint-hud**](https://sdoolman.github.io/maplesprint-hud/) and open **`⚙ Setup`**.
2. Click **`⬇ WireGuard .conf`** to download a unique split-tunnel config (`ms_HHMMSS.conf`, WireGuard-legal name so repeat downloads never collide).
3. Import the `.conf` file in [**WireGuard for Windows**](https://www.wireguard.com/install/) and click **Activate**.

<details>
<summary>📄 Example Windows WireGuard split-tunnel config</summary>

```ini
[Interface]
PrivateKey = <CLIENT_PRIVATE_KEY>
Address = 10.66.66.2/32

[Peer]
PublicKey = <ENDPOINT_PUBLIC_KEY>
Endpoint = 127.0.0.1:51820
AllowedIPs = 158.115.192.0/19
PersistentKeepalive = 25
```

</details>

---

### 3️⃣ Features Overview

- **⚡ Live HUD:**
  - Real-time **Session `EXP / HR`**, **5-Minute Rolling `EXP / HR`**, **15s Idle Auto-Pause** (`ACTIVE` / `PAUSED`), **Level Progress `%` & `ETA`**, **Kills / Min**, **HP/MP**, **Consumables Spend** (inline custom unit cost editor), and an explicit **3-part Net Balance** (`Mesos +X · Drops +Y · Supplies -Z` with optional Cozy Markets FM pricing).
  - **Inline `🎯 Set Goal` Popover** and top-bar **`✂ Split Sprint`** to cut a clean sprint boundary without losing connection or character state.
  - **⧉ Mini Overlay:** Pop out an always-on-top Picture-in-Picture mini HUD with an inline **`⚙` Customizer** (7 toggleable & drag-reordered tiles + **Slim Ticker**, **Compact Grid**, and **Side Dock** auto-fit layouts).
  - **Live Feed** with category filters (`All`, `EXP`, `Kills`, `Drops`, `Mesos`, `Milestones`).

- **📈 Sprints & Timeline:**
  - **Autonomous Sprint Detection** with configurable **`⚙ Auto-Sprint Rules`** (`Min Active Mins`, `Min Kills`, `Idle Close Mins`, `Return Grace Secs`) that automatically absorb quick town pot-runs.
  - **Studio Swimlane Timeline** with inline SVG `EXP / HR` sparklines, contextual **Inspector Bar** (`⇄ Merge Next`, `✂ Split`, `✕ Exclude`, `↺ Reset Edits`), **Computed Sprints** & **By Map Rollup** tables, and CSV export.

- **🏆 Challenges:**
  - **Top 20 Configurable Challenges** across `EXP`, `Combat`, `Economy`, `Loot`, `Pace`, `Exploration`, and `Consistency` — drag-and-drop between Library and Active Board (up to 10 active).
  - Customize **Any Monster**, **Specific Item / Scroll**, **Drop Category** (`Equipment`, `Scrolls`, `Ores & Gems`, `Valuable Drops`, `All Drops`), or numeric targets/caps, plus **`⚡ Sync to My Pace`** to calibrate targets to your measured Timeline speed.

- **🧭 Planner & Vault:**
  - **🗺️ Map & Drop Finder:**
    - **⚡ Leveling (EXP):** Transparent 0–100 map scoring (`±4 Lv` fit, inverse `HP/EXP` efficiency, spatial mob density, elemental/class synergy) alongside your recorded Timeline `EXP / HR`.
    - **🎁 Drop Hunting:** Multi-token & MapleStory alias item search (e.g. `Gloves ATT 60%`, `gfa 60`, `Steely`) across OSMS items/scrolls + Cozy Markets, live FM price badge, 1-click **Henesys.gg ↗** & **MeowDB ↗** lookups, saved dropping monster tags, and map rankings powered by your synced **Build & Combat** TTK & Hit %.
  - **⚔ Build & Combat:** Auto-synced stats, equipped gear, and learned skills with What-If stat/buff overrides, exact Classic World accuracy, hits-to-kill distribution, and monster comparison table.
  - **💼 Portfolio:** Track bank/vault holdings with opt-in **Record Bank Transfer** auto-capture, inline Avg Cost / FM Price editing, 30-day market sparklines (via **Cozy Markets**), and allocation donut chart.
  - **📈 Progress & Roadmap:** Unified single-screen lifetime dashboard with **4 Lifetime KPIs**, a **14-Day Grind Trend** SVG bar & moving-average chart (backed by persistent archived daily rollups beyond the 120-sprint window), **Personal Records**, and an interactive **Leveling Milestone Roadmap** (`Lv.30 / 50 / 70 / 80 / 100` or custom target) with auto-recommended maps and projected grind time & mesos.

---

## 🧩 Open Data & Bring Your Own Codec (BYOC)

You own your local network data. `maplesprint-endpoint` and the HUD are intentionally decoupled from any proprietary packet parser:

- **Game Data & Market Prices:** Static Classic World game metadata is loaded from [OSMS Data Explorer](https://osmsdataexplorer.com) (`maps`, `monsters`, `items` + `scrolls`, `skills`). Optional Free Market prices are provided by [Cozy Markets](https://cozy.markets) (`Windia` / `Zenith`, opt-in in **`⚙ Setup`**).
- **How the Hosted HUD Ships `codec.mjs`:** On GitHub Pages ([`sdoolman.github.io/maplesprint-hud`](https://sdoolman.github.io/maplesprint-hud/)), the pre-built `codec.mjs` artifact is pulled automatically during the GitHub Actions Pages deployment (`ci.yml`) so codec bundles are never tracked in git.
- **Use Your Own Custom Codec (`?codec=`):** Pass any ES module URL via `?codec=http://127.0.0.1:3000/my-codec.mjs` (or drop a `codec.mjs` file alongside `web/index.html`).
- **Consume the Local Stream Directly:** Any local script or third-party overlay can connect to `ws://127.0.0.1:47821/ws` to read raw TCP segments (`{ "type": "raw_chunk", "flow", "seq", "sport", "data" }`).

<details>
<summary>🔌 Custom Codec ES Module Interface (<code>MapleDecoder</code>)</summary>

```js
// Example custom codec module (?codec=http://127.0.0.1:3000/my-codec.mjs)
export class MapleDecoder {
  /**
   * @param {string} flow     TCP flow identifier ("srcIP:sport->dstIP:dport")
   * @param {number} seq      TCP sequence number (uint32)
   * @param {Uint8Array} raw  Raw TCP payload bytes
   * @returns {Array<{ type: string, ts: number, [key: string]: any }>}
   */
  feedChunk(flow, seq, raw) {
    return [];
  }

  reset() {}
}
```

</details>

---

## 🧑‍💻 Local Development

All HUD source code is strict TypeScript in `src/` (compiled to gitignored `web/js/`):

```bash
npm install
npm test          # strict tsc build + 33 Node unit tests
cd relay && go test ./...
```

Serve `web/` locally with any static server (e.g. `python -m http.server 4173 --directory web`).

---

## 🛠️ Troubleshooting

| Problem | Quick Fix |
|---|---|
| **Endpoint shows `Offline` in dashboard** | Make sure `maplesprint-endpoint-windows-amd64.exe` (`v1.3.0+`) is running and Setup URL is `http://127.0.0.1:47821` |
| **WireGuard tunnel shows `Waiting (:51820)`** | Import the downloaded `ms_HHMMSS.conf` in WireGuard for Windows, click **Activate**, then change map or channel once in-game |
| **Mini overlay doesn't float on top** | Use Chrome or Edge (which support the W3C Document Picture-in-Picture API) |

---

## 🤝 Contributing & License

Pull requests for HUD improvements or Go relay fixes are welcome — see [`CONTRIBUTING.md`](CONTRIBUTING.md).  
Licensed under the [MIT License](LICENSE).
