# Vimperium vs @bedware/ui — what deviates (2026-12-10)

Rule: `AGENTS.md` → "Look comes from the design system". Tick a line off when it is done.

## A. Bug in the design system itself — fix in bedware-design

- [x] (@bedware/ui 0.8.1) `Segmented`: the hovered first option fills a plain rectangle (`.bw-seg__opt:hover { background }`), not the frame's cut shape, so its top-left cut shows as a wedge (Dark pages popover: Inherit). Same in Runwa.

## B. The design system has it — replace ours

- [x] `GroupPage.tsx` ~261: the Sites switcher is a hand-made segmented control (rounded, `bg-secondary`) → `Segmented`.
- [x] `globals.css` `.dark-pages-state`: the moon's state square → `Dot` (tone success / error) on the `IconButton`.
- [x] `SiteInfoPopup.tsx` `ROW_BUTTON`: rows built by hand → `MenuItem submenu`.
- [x] (0.9.0, UrlLine) `globals.css` 746–748: light theme, INSERT — `.bw-iconbtn--bare:hover` redrawn on the yellow address bar. Needs a DS variant (bare button on the plate) → then C.

Chosen on bedware-design's `gaps.html`, recorded in its DECISIONS.md (2026-12-10); in @bedware/ui 0.9.0.

## C. Missing from the design system — add there first, owner approves, then use

- [x] (0.9.0) Multi-select segmented (Settings → Search → "search by" chips, `SettingsDialog.tsx` ~3151, `role="checkbox"` buttons).
- [x] (0.9.0) `OverrideNote` in a success tone ("Vimperium superpowers", `globals.css` 877–881).
- [x] (0.9.0) `Select` disabled look (hatched, `globals.css` 884).
- [x] (0.9.0) `.field` (`globals.css` 42–97): the field look for boxes `InputField` can't be (the address, previews).
- [x] (0.9.0) Address bar as a line with the INSERT plate (`.url-line`, `.mode-line`, light-theme plate, `globals.css` 682–771).
- [x] (0.9.0) Vim mode label (`.vim-mode`) → `VimModeLabel` from `@bedware/ui/vim-form`. The mode edge (`.mode-edge`, `.mode-line` glint) stays Vimperium's own (owner, bedware-design/DECISIONS.md 2026-12-10).

## D. Look again (complex rows, may stay)

- [ ] Bookshelf and Sidebar rows (`rounded-lg` rows with drag and drop) vs `ListRow`.
- [ ] Raw `<button>`s: `DownloadsPage` 886, `PlacePage` 644, `Sidebar` 1482, `SettingsDialog` 2576 / 2657 / 4215 — text-like buttons; `LinkButton` or `ListRow` where they fit.
