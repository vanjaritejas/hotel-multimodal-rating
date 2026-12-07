# Trustcheck design system

Direction: **a bright, friendly hotel-booking site** that happens to grade trust.
It should feel like a place you'd plan a trip on: sky-blue header band, a big
white search panel that overlaps it, horizontal hotel result cards with a score
box on the right, and small map thumbnails instead of stock photos. Light
first; dark mode follows the system setting.

Reference for feel: mainstream travel booking sites (the user's Yatra screenshot).
Patterns borrowed: overlapping search panel, tabbed search, deal-style ribbons,
result rows with a score box. Not borrowed: any logo, brand color, illustration or copy.

## Color

| Token | Light | Dark | Role |
|---|---|---|---|
| `--bg` | `#f3f6fa` | `#0f141a` | Page background |
| `--surface` | `#ffffff` | `#171e26` | Cards, panels, nav |
| `--surface-2` | `#eef2f7` | `#1f2832` | Quiet fills, chips, inputs |
| `--line` | `#dfe5ec` | `#2a3540` | Borders, dividers |
| `--ink` | `#14212e` | `#e8eef4` | Body text, headings |
| `--ink-2` | `#4b5a6a` | `#a7b3bf` | Secondary text |
| `--ink-3` | `#6e7c8a` | `#7f8c98` | Captions, axis labels |
| `--primary` | `#0a66c2` | `#5aa9f5` | Buttons, links, active tab, focus ring |
| `--primary-ink` | `#ffffff` | `#06223d` | Text on primary |
| `--primary-soft` | `#e6f0fb` | `#13283d` | Selected chip, hover fills |
| `--accent` | `#e8590c` | `#ff8a4c` | Ribbons and "red flags" deal-style tags only |
| `--sky-1` / `--sky-2` | `#cfe6fb` / `#f3f6fa` | `#12263a` / `#0f141a` | Header band gradient (top to page) |
| `--good` | `#12804a` | `#4cc68a` | Grade A, praise, "matches" |
| `--warn` | `#b25a00` | `#f0a948` | Grade C, warnings |
| `--bad` | `#c3332b` | `#f2776e` | Grade D, complaints, drops |
| `--*-soft` | tinted fills of the three above | | Badges, bars |

Grade B uses `--primary`. All text pairs meet 4.5:1 on their background.

## Typography

One family: **Plus Jakarta Sans** (400, 500, 600, 700, 800). Rounded and
friendly like booking sites, still crisp at small sizes.

| Step | Size / line | Use |
|---|---|---|
| display | 40/46, 800 | Hero heading (32/38 on phones) |
| h1 | 30/36, 800 | Page titles |
| h2 | 20/28, 700 | Section titles |
| h3 | 16/22, 700 | Card titles |
| body | 16/26, 400 | Text |
| small | 14/20, 500 | Meta, chips |
| tiny | 12/16, 600 | Labels, ribbons (uppercase allowed) |

Numbers use `font-variant-numeric: tabular-nums` in tables and scores.

## Spacing and layout

4-based scale: 4, 8, 12, 16, 20, 24, 32, 48, 64. Content width 1200px with a
16px gutter on phones. Sections are separated by 48px (32px on phones).

## Shape and depth

Radius: `--r-sm` 8px (inputs, chips), `--r-md` 12px (cards), `--r-lg` 18px
(search panel), pills 999px. Shadows: `--shadow-1` for cards
(`0 1px 3px rgba(16,32,48,.08)`), `--shadow-2` for the raised search panel
(`0 14px 36px rgba(16,32,48,.14)`). No shadows in dark mode; borders carry the edges.

## Components

- **Nav**: white bar, logo left, text links, one primary button ("Check a listing") right.
- **Buttons**: primary (filled `--primary`), secondary (white with border), quiet (text only).
  Hover darkens 8%; focus shows a 2px `--primary` ring with 2px offset; disabled 55% opacity.
- **Search panel**: white, `--r-lg`, `--shadow-2`, overlaps the sky band. Tabs on top
  (pill style, active = `--primary-soft` with `--primary` text), fields in a row with
  small grey labels over large values, one big primary Search button.
- **Result card**: horizontal. Map thumbnail left (168px), name, area and warning chips
  in the middle, score box right: listed score in a filled square plus a word
  ("Very good"), recent-guest score and trust grade under it.
- **Ribbon**: small `--accent` tag in the top-left of a card for "Red flags".
- **Chips**: `--surface-2` fill; status chips use the soft status colors.
- **Footer**: three short columns on `--surface`, a line of data credits.

## Imagery and icons

- No stock photos: hotels and cities show **real OpenStreetMap thumbnails** of their own
  location, so every image is true.
- Icons: simple inline SVG line icons, 1.75px stroke, 20px, drawn in `currentColor`.
  No emoji as icons.
