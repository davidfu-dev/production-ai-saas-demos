# DESIGN.md — IBM Carbon / Swiss Grid Design System (`saas-starter-kit`)

## 1. Visual Direction
**IBM Carbon v11 + International Typographic Style (Swiss Grid)** — engineered for SaaS operations consoles, auth/tenant management, and Stripe webhook diagnostics.

## 2. Non-Negotiable Constraints (Anti-AI-Slop Rules)
1. **Strict `0px` Border Radius**: Every structural element (buttons, inputs, tabs, badges, alerts, tables, panels, modals) uses `border-radius: 0`. No rounded pill badges (`999px`) and no floating rounded cards.
2. **Zero Drop Shadows**: Never use `box-shadow` for elevation. Communicate hierarchy strictly through `1px` structural grid rules (`#e0e0e0`, `#c6c6c6`) and two-layer surface contrast (`#ffffff` vs `#f4f4f4`).
3. **Single Chromatic Accent**: Reserve `#0f62fe` (IBM Blue 60) exclusively for primary buttons, active underlines, focus outlines, and selected row bars. Zero gradients, zero neon glows, zero generic Tailwind emerald/purple palettes.
4. **Tabular Numeric Alignment**: Enforce `font-variant-numeric: tabular-nums` on all prices, event IDs, latency metrics, timestamps, and status codes.

## 3. Color Tokens
| Token | Hex | Role |
| --- | --- | --- |
| `--cds-shell-bg` | `#161616` | 48px high-contrast engineering top bar (Carbon Gray 100) |
| `--cds-bg` | `#ffffff` | Primary canvas & active data tables |
| `--cds-layer-01` | `#f4f4f4` | Inputs, table headers, subheaders, sidebars (Gray 10) |
| `--cds-layer-hover` | `#e8e8e8` | Subtle flat hover fill |
| `--cds-border-subtle` | `#e0e0e0` | 1px interior grid & table rules (Gray 20) |
| `--cds-border-mid` | `#c6c6c6` | Column splitters & table header bottom rule |
| `--cds-border-strong` | `#8d8d8d` | Input bottom borders & structural anchors (Gray 50) |
| `--cds-text-primary` | `#161616` | Primary text (Gray 100) |
| `--cds-text-secondary` | `#525252` | Secondary metadata & labels (Gray 70) |
| `--cds-interactive` | `#0f62fe` | Primary buttons, focus ring, active underline (Blue 60) |
| `--cds-success` | `#198038` | Active subscription / verified webhook / HTTP 200 |
| `--cds-warning-bar` | `#f1c21b` | Duplicate idempotent skip / past_due / test mode notice |
| `--cds-error` | `#da1e28` | Invalid signature / 401 / 403 / 429 errors |

## 4. Typography
- **UI Sans**: `"IBM Plex Sans", "Helvetica Neue", Helvetica, Arial, sans-serif` (400, 500, 600).
- **Technical Mono**: `"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`.
