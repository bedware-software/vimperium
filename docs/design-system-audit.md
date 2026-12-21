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

## D. Looked at 2026-12-10

Replaced:
- [x] Settings → About, the open-source credits: hand-made rows → `MenuItem` (license badge and link icon as its actions).
- [x] Settings → Passwords, the masked password: was a button that revealed it; now plain text, the eye button beside it reveals.

Missing from the design system — a second round in bedware-design, owner picks, then replace:
- [x] (0.11.0) A two-line list row (title + note under it, icon tile on the left, opens on click): Settings → Passwords' saved logins (`SettingsDialog.tsx` ~2576). `ListRow` is one line.
- [x] (0.11.0) A row's title that opens what it names (text, underline on hover): Downloads' file name (`DownloadsPage.tsx` ~886). `LinkButton` colours it as a link.
- [x] (0.11.0) A clickable hint in a hint bar: the place page's "Open in <browser>" (`PlacePage.tsx` ~644). `Hint` is not a control.
- [x] (0.12.0) Sidebar and Bookshelf rows → TreeList / TreeRow / TreeGroup / TreeDrop / TreeNewRow; the sidebar's own CSS (label column, guide lines, group-row padding, density padding) deleted from globals.css.
- [x] (0.13.0) Bookshelf's Archive fold header → TreeSection; the empty-list rows and their drop highlight → TreeEmpty; an archived reading's fade → TreeRow muted.
- [x] (0.14.1) Sidebar rows shrank (32 → 24px, New Tab 19px) once the tabs overflowed the tree: fixed in TreeList (Вече #176), no workaround here.
- [ ] Lost with the tree, DS has no equivalent: the current row's cap in accent, New Tab's key in the label column while the keys' help is open (now on hover).
