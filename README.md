# 🎟️ Spoiler Blocker

A Chrome extension that blurs spoilers on **YouTube**, **Reddit**, and **X/Twitter** based on your own keyword list — one click (or hover) to reveal.

No accounts, no servers, no tracking. Everything runs locally and is stored with `chrome.storage.sync`.

## Features

- **Keyword-based blurring** on YouTube (titles, thumbnails, comments), Reddit (posts, comments), and X/Twitter (tweets).
- **Whole-card blur on YouTube** — when a title matches, the thumbnail is blurred too, not just the text.
- **Word-boundary matching** — `"Technoblade"` correctly matches `"Technoblade's"` without matching unrelated substrings.
- **Click to reveal**, or enable **reveal on hover** in settings.
- Adjustable blur intensity (light / medium / heavy).
- Toggle individual keywords on/off, or **clear all** with one button.
- Non-destructive: blur is applied via CSS + a floating overlay, never by moving or rewriting the host page's DOM — so it won't break YouTube/Reddit/Twitter's own rendering.

## Installation (unpacked / developer mode)

1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome (or any Chromium-based browser).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the project's root folder.
5. Pin the extension and click its icon to add keywords.

## Usage

1. Click the extension icon.
2. Type a show, movie, team, or any term you want to avoid spoilers for, and click **Add**.
3. Browse YouTube, Reddit, or X normally — matching content is blurred automatically.
4. Click a blurred item (or hover, if enabled in Settings) to reveal it.
5. Toggle keywords off, remove individual ones, or use **Clear all** to start over.

## How it works

- `content/content.js` is injected into supported pages. It scans for platform-specific selectors (e.g. video titles, post titles, tweet text), tests each against your keyword list using word-boundary regexes, and applies a `sb-blurred` CSS class plus a floating "reveal" overlay positioned over the matched element — without altering the page's own DOM tree.
- A `MutationObserver` (debounced) re-scans on page changes, since all three platforms load content dynamically while you scroll.
- Settings (`keywords`, `isEnabled`, `blurStrength`, `revealOnHover`) live in `chrome.storage.sync` and are read by both the popup (`popup/`) and the content script.

## Project structure

```
manifest.json          Extension manifest (MV3)
background.js          Service worker
popup/                 Toolbar popup UI (HTML/CSS/JS)
content/               Content script + styles injected into supported pages
icons/                 Extension icons
fonts/                 Bundled webfonts (SIL OFL licensed, see fonts/OFL.txt)
_locales/              i18n messages
```

## Privacy & permissions

- `storage` — to save your keyword list and settings locally/synced to your Google account.
- `activeTab` and host permissions for YouTube, Reddit, and X — required to inject the content script that performs the blurring.
- No network requests are made by this extension (`connect-src 'none'` in its CSP) and no data is collected or sent anywhere.

## Contributing

Issues and pull requests are welcome. Please keep changes scoped and avoid introducing build tooling unless necessary — this is a plain HTML/CSS/JS extension by design.

## License

MIT — see [LICENSE](LICENSE). Bundled fonts (`fonts/`) are licensed separately under the SIL Open Font License (`fonts/OFL.txt`).
