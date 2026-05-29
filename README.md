# YTSubs Folders

A Firefox extension that lets you organise your YouTube subscriptions into custom folders in the left-hand sidebar. Built as a bookmarks-style tool — you curate which channels you care about, rather than relying on YouTube's limited subscription list.

> **Use at your own risk.** This extension injects content into the YouTube interface. YouTube may change its layout at any time, which could cause the extension to break. It is not affiliated with or endorsed by YouTube or Google.

---

## Features

- **Folder sidebar** — replaces YouTube's subscription list with collapsible folders you define
- **Add from any page** — an "+ Add to folder" button appears next to the Subscribe button on channel pages and video watch pages, so you can organise a channel the moment you discover it
- **Instant load** — folder contents render immediately from stored data; no waiting for YouTube's subscription list to load
- **Unlimited channels** — not capped by YouTube's ~100 subscription display limit
- **Drag to organise** — drag channels between folders directly in the sidebar
- **Unorganised group** — channels in your subscription list but not yet in a folder appear at the bottom automatically
- **Import / Export** — back up and restore your folder setup as JSON via the extension popup

---

## Installation

### From a release (recommended)

1. Download the latest `.xpi` file from the [Releases](../../releases) page
2. In Firefox, go to `about:addons`
3. Click the gear icon → **Install Add-on From File…**
4. Select the downloaded `.xpi`

### From source

```bash
git clone https://github.com/your-username/YT-folders.git
```

1. Go to `about:debugging` in Firefox
2. Click **This Firefox** → **Load Temporary Add-on…**
3. Select the `manifest.json` file from the cloned folder

---

## Usage

### Creating folders

Click the extension icon in the toolbar to open the popup. Type a folder name and click **Add**.

### Adding channels to folders

Two ways:

1. **From a channel or video page** — an "+ Add to folder" button appears next to the Subscribe button. Click it and choose a folder from the dropdown.
2. **From the sidebar** — drag any channel from the Unorganised group (or from within a folder) and drop it onto a folder header.

### Managing folders

- **Rename** — click the pencil icon on any folder in the popup
- **Delete** — click the bin icon (channels return to Unorganised)
- **Remove a channel** — expand a folder in the popup and click × on the channel chip

### Import / Export

Use the **Export** button in the popup to save your folder configuration as a JSON file. Use **Import** to restore it.

---

## How it works

Channel metadata (name, avatar URL) is stored locally in the browser using `browser.storage.local` the first time you add a channel to a folder. The sidebar renders entirely from this stored data — it does not depend on what YouTube's interface currently shows. This means:

- Folders load instantly, even on slow connections
- All channels you have ever added appear, regardless of YouTube's subscription display limit
- The extension keeps working even if you have hundreds of subscriptions

---

## Permissions

| Permission | Reason |
|---|---|
| `storage` | Save folder structure and channel metadata locally |
| `tabs` | Communicate between the popup and the active YouTube tab |
| `*://www.youtube.com/*` | Inject the sidebar UI and page buttons |

No data is sent to any external server. Everything is stored locally in your browser.

---

## Compatibility

- Firefox 109+
- Manifest V3

Chrome/Edge are not currently supported (the extension uses the `browser.*` WebExtension API).

---

## Contributing

Issues and pull requests are welcome. YouTube's interface changes frequently — if something breaks please open an issue with the URL of the page where it broke and, if possible, the relevant section of the page HTML.

---

## License

MIT — see [LICENSE](LICENSE) for full terms.

This project is not affiliated with or endorsed by YouTube or Google LLC.
