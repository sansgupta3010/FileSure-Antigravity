# FileSure — Company Story (`Tarangini Packaging Private Limited`)

Turns raw Indian company filings JSON into a clear, audited, one-minute narrative — built as if going live on **filesure.in** for CAs, lawyers, and business owners.

> **Live link:** *(add your GitHub Pages / Vercel / Netlify URL after deploying)*  
> **Repository:** *(add your public GitHub URL)*  
> **AI Chats:** Place raw exported Markdown logs in [`ai-chats/`](./ai-chats/)

---

## What it does

1. **60-second executive story** — plain-English summary of how the company started, grew, raised capital, changed directors, and performed, with clickable era chapters that spotlight years on the charts.
2. **Revenue, profit & margin visuals** — pure SVG charts normalized internally to exact integer rupees, with a one-click display toggle between **₹ Crores** and **₹ Lakhs** (Indian numbering format).
3. **Transparent forensic audit** — automatically flags every hidden problem in the data, explains *what was found*, *why it matters*, and *how it was handled*, with side-by-side raw vs canonical comparison tables.
4. **Interactive data-ambiguity toggle** — never silently rewrites an official filing. For `S1239` (FY 2023-24), switch instantly between **Probable crores\***, **As filed (lakhs)**, and **Exclude** to see the exact impact on charts, margins, and cumulative profit.
5. **Filing compliance matrix & timeline** — Indian financial year convention (1 Apr – 31 Mar), searchable and filterable by category (`Accounts`, `Annual returns`, `Capital & loans`, `Directors`, `Issues & gaps`, `Superseded / dup`).
6. **Edge-case resilience (Load JSON modal)** — test **Empty**, **Malformed JSON**, **Dirty & XSS payload**, or **500+ filings (30 yrs)** directly in the browser via presets, drag-and-drop upload, or pasted JSON. 100% client-side.
7. **Mobile-first & print-ready** — responsive from `360px` phones to `1440px` desktops, plus a clean `@media print` dossier stylesheet.

---

## Hidden problems found in `data/filings.json` (19 raw → 18 unique)

| Severity | Filing(s) | Problem found | How it is handled |
|---|---|---|---|
| **Critical** | `S1190` vs `S1102` | Sample Bank loan (₹1.20 Cr) **repaid** `2019-06-30` is dated **204 days before** it was **registered** `2020-01-20`. ID clue: `S1190` sits numerically between `S1171` (Dec 2022) and `S1204` (Oct 2023), suggesting a mistyped year or backdated entry. | Original date preserved unchanged; loan status marked **Date conflict** instead of falsely showing "Repaid". |
| **Critical** | `S1239` | FY 2023-24 labeled `lakhs` (`8.91` rev / `0.77` profit) implies a −98.6% crash and +12,522% rebound, yet net margin (**8.64%**) sits cleanly between FY 2022-23 (**8.46%**) and FY 2024-25 (**9.10%**). Strong 100× unit typo (`crores` vs `lakhs`). | Flagged with amber hatched bar and **Unit?** badge. Interactive toggle lets users view *Probable crores\**, *As filed (lakhs)*, or *Exclude*. Raw filed value always shown. |
| **Critical** | `FY 2020-21` | Entire **missing financial year** — no Accounts and no Annual return filed (only Dec 2020 director transition events `S1130`/`S1131`). | Explicit empty dashed slot on charts, **broken trend line** across the gap (no interpolation), and multi-year gap labeling on FY 2021-22 growth. |
| **Warning** | `Annual returns` | Only **3 of 9** financial years have an Annual return (`2016-17`, `2017-18`, `2022-23`). Shareholders jumped 2 → 5 without intermediate returns to confirm exact year. | Highlighted in the **Filing Compliance Matrix** and noted in governance/capital snapshot cards. |
| **Resolved** | `S1081` (×2) | Exact **duplicate** filing with mixed date format: `29/10/2019` (`DD/MM/YYYY`) vs `2019-10-29` (ISO). | Dates normalized to ISO `YYYY-MM-DD`; canonical ISO record kept; duplicate removed from totals and archived under *Superseded / dup*. |
| **Resolved** | `S1166` vs `S1171` | FY 2021-22 Accounts **revised** 49 days later (`+₹10.0 L` revenue, `−₹1.7 L` profit). | Latest revised filing (`S1171`) used; original (`S1166`) preserved with side-by-side diff. |
| **Resolved** | All Accounts | **Mixed units**: `rupees` (1), `lakhs` (6 active), `crores` (1), plus `*_inr` on event filings. | Converted to canonical integer rupees internally; toggleable display in **₹ Crores** or **₹ Lakhs**. |
| **Note** | Array order & `S1129` | Raw JSON is **out of chronological order** (`S1130`/`S1131` Dec 2020 appear after `S1129` Jan 2021). `S1129` (FY 2019-20) filed `2021-01-12` (~2.5 months past typical late-Oct window; COVID-era extension likely). | Sorted chronologically by normalized date and grouped into Indian financial years; delayed filing flagged neutrally. |

---

## Architecture

Zero-build, zero-runtime-dependency ES modules for instant deployment on any static host and minimal failure surface:

```mermaid
flowchart LR
  Input["filings.json / Paste / Upload"] --> Parser["src/parser.js\nValidate schema, dates, units"]
  Parser -->|"ok"| Analyzer["src/analyzer.js\nDedup, revisions, gaps,\nunit anomalies, chronology"]
  Parser -->|"empty / error"| EmptyState["Empty / Error UI"]
  Analyzer --> VM["buildViewModel()\nunitMode × suspectUnitMode"]
  VM --> Charts["src/charts.js\nPure SVG charts + tooltips"]
  VM --> UI["src/ui.js\nXSS-safe DOM rendering"]
  Samples["src/samples.js\nEdge-case presets"] --> Parser
```

### File map

- `index.html` — Semantic shell, accessible landmarks, Load JSON modal
- `styles.css` — Light editorial registry theme (`Plus Jakarta Sans`, `Newsreader`, `JetBrains Mono`), responsive breakpoints, `@media print` dossier styles
- `data/filings.json` — Unmodified source dataset from FileSure
- `src/parser.js` — Pure validation, strict calendar date normalization (`YYYY-MM-DD`, `DD/MM/YYYY`, `DD-MM-YYYY`), Indian FY mapping, safe unit conversion
- `src/analyzer.js` — Pure forensic audit engine + dynamic view-model & narrative generator
- `src/charts.js` — Zero-dependency responsive SVG combo bar chart and broken-segment margin line chart with keyboard/mouse/tap tooltips
- `src/ui.js` — Escaped DOM rendering (`esc()` on every dynamic string to block XSS)
- `src/samples.js` — Built-in Empty, Malformed, Dirty/XSS, and 520-filing (30-year) stress-test generator
- `src/main.js` — State controller, modal/drag-drop/export wiring
- `tests/test_runner.html` — Browser-runnable automated test suite (17 assertions)

---

## Key design decisions

- **Never silently "fix" source records:** An MCA-style product for CAs and lawyers loses trust if it alters official numbers without telling the reader. Both the raw filed value and the probable unit interpretation are always shown explicitly.
- **Break trend lines across missing years:** Connecting FY 2019-20 directly to FY 2021-22 visually fabricates FY 2020-21 data. Empty dashed slots and disconnected SVG path segments keep the gap honest.
- **Use first *full* financial year for CAGR:** FY 2016-17 is a ~8.7-month partial year (incorporated 11 Jul 2016), so CAGR uses FY 2017-18 → FY 2024-25 (**42.0%**) rather than an artificially inflated partial-year baseline.
- **Zero-build static architecture:** Pure ES modules + inline SVG avoids build breakage, CDN outages, and heavy bundles, keeping first load tiny on mobile networks.

---

## Run locally

```bash
python3 -m http.server 8765
```

- App: `http://127.0.0.1:8765/`
- Test suite: `http://127.0.0.1:8765/tests/test_runner.html`

---

## Deploy (free static host)

### Option A: GitHub Pages
1. Push this repo to a **public** GitHub repository (make sure `ai-chats/` contains your raw `.md` chat export first!).
2. Go to **Settings → Pages → Build and deployment**.
3. Set Source to **Deploy from a branch**, Branch `main`, Folder `/ (root)`.
4. Save — `.nojekyll` is already included, so the site goes live in ~1 minute.

### Option B: Vercel / Netlify
- **Vercel:** Import the GitHub repo; framework preset **Other**, build command *(empty)*, output directory `.`. `vercel.json` is already included.
- **Netlify:** Drag & drop the folder or connect the GitHub repo with publish directory `.` and no build command.
