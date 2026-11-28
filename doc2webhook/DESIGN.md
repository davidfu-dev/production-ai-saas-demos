# DESIGN.md — IBM Carbon / Swiss Grid Design System (`doc2webhook`)

## 1. Visual Direction
**IBM Carbon v11 + International Typographic Style (Swiss Grid)** — engineered for financial document verification, schema inspection, and webhook debugging.

## 2. Non-Negotiable Constraints (Anti-AI-Slop Rules)
1. **Strict `0px` Border Radius**: Every structural element (buttons, inputs, tabs, badges, alerts, tables, panels, drawers) uses `border-radius: 0`. No rounded pill badges (`999px`) and no soft floating cards (`8px–16px`).
2. **Zero Drop Shadows**: Do not use `box-shadow` for elevation. Communicate hierarchy exclusively through `1px` structural grid lines (`#e0e0e0`, `#c6c6c6`) and two-layer surface contrast (`#ffffff` vs `#f4f4f4`).
3. **Single Chromatic Accent**: Reserve `#0f62fe` (IBM Blue 60) strictly for primary actions, active tab rules, focus outlines, and selected row indicators. Do not use gradients, neon glows, or generic Tailwind emerald/indigo palettes.
4. **Tabular Numeric Alignment**: Enforce `font-variant-numeric: tabular-nums` on all monetary figures, quantities, latency counters, token totals, and USD costs.

## 3. Color Tokens
| Token | Hex | Role |
| --- | --- | --- |
| `--cds-shell-bg` | `#161616` | 48px high-contrast engineering top bar (Carbon Gray 100) |
| `--cds-bg` | `#ffffff` | Primary canvas & active data tables |
| `--cds-layer-01` | `#f4f4f4` | Inputs, table headers, subheaders, actions footer (Gray 10) |
| `--cds-layer-hover` | `#e8e8e8` | Subtle flat hover fill |
| `--cds-border-subtle` | `#e0e0e0` | 1px interior grid & table rules (Gray 20) |
| `--cds-border-strong` | `#8d8d8d` | Input bottom borders & structural anchors (Gray 50) |
| `--cds-text-primary` | `#161616` | Primary text (Gray 100) |
| `--cds-text-secondary` | `#525252` | Secondary metadata & labels (Gray 70) |
| `--cds-text-helper` | `#6f6f6f` | Helper hints & timestamps (Gray 60) |
| `--cds-interactive` | `#0f62fe` | Primary buttons, focus ring, active underline (Blue 60) |
| `--cds-support-success` | `#198038` | Schema valid / reconciled / HTTP 2xx (Green 60) |
| `--cds-support-warning` | `#f1c21b` | Auto-repaired retry / BYOK required notices (Yellow 30) |
| `--cds-support-error` | `#da1e28` | Validation failure / SSRF block / HTTP 4xx-5xx (Red 60) |

## 4. Typography
- **UI Sans**: `"IBM Plex Sans", "Helvetica Neue", Helvetica, Arial, sans-serif` (weights 400, 500, 600).
- **Technical Mono**: `"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`.
- **Scale**: Dense 13–14px functional workbench scale; 11px uppercase tracked section labels (`0.08em`).
