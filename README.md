# ![Bookmarks for OpenCode Desktop](./assets/bookmarks-banner.webp)

Save prompts and responses, then jump back to them from the right panel. Each session keeps its own bookmarks, even after you close the tab.

Bookmarks **2.0.1** supports **OpenCode Desktop 2.6.4 and 2.6.3**. We tested this patch on macOS with 2.6.4. The banner shows Bookmarks 1.0.0 on OpenCode Desktop 2.5.1.

## Install

> [!TIP]
> You can ask an AI assistant with local file access to install the plugin from this folder and keep your existing settings and plugins.

1. Extract the built archive to a permanent location. Find the folder containing `package.json` and `gui/plugin.toml`. To [build from source](#building-from-source), see below.
2. Add that folder’s absolute path to the `plugins` list in your global `~/.config/opencode/opencode.json` or `opencode.jsonc`. Keep any existing entries.

   ```json
   {
     "plugins": ["/absolute/path/to/opencode-response-bookmarks"]
   }
   ```

3. Enable **Bookmarks** in OpenCode. In a session, choose **+ → Bookmarks** in the right panel or run **Toggle Bookmarks**.

OpenCode asks for network and process permissions when you enable the plugin. Bookmarks uses them only for the optional v1 reader. You can use all other features without downloading it.

In a narrow window, use **More → Bookmarks**. Choose a bookmark to highlight its message behind the drawer. Press **Esc** or click outside to dismiss the drawer.

## Import v1 bookmarks (optional)

To bring over bookmarks from OpenCode Desktop 2.5.1, run **Import v1 bookmarks** from the command palette. There are two ways to import.

- **Read from this computer** requires Desktop 2.6.4 or newer. Choose **Download and run** to get the reader for your platform from GitHub. Bookmarks verifies its SHA-256 checksum, caches it and opens the old database read-only. The reader runs locally on macOS, Windows and Linux (x64 and ARM64).
- **Use JSON backup** lets you paste a v1 export offline, including on Desktop 2.6.3.

Review the counts and choose **Import** to add missing bookmarks to their original sessions. Existing bookmarks keep their edits. Cancelling leaves your bookmarks unchanged.

<a name="desktop-smoke-test"></a>

## Using bookmarks

- Right-click a sent prompt or completed response and choose **Bookmark prompt** or **Bookmark response**.
- On completed responses, the bookmark button sits to the left of **Copy**, even in narrow windows. In right-to-left layouts, it appears below **Copy**. A filled icon marks a saved response.
- Choose **Remove bookmark** or click a filled icon to remove it. **Undo** lasts five seconds.
- Select a bookmark to jump to the original message. Use its **⋯** menu to rename, pin or copy it.
- Click the eye to **View full message** without moving the conversation. It sits above **⋯** in regular view and beside it in compact view. The reader shows formatted responses, literal prompt text and attachment names. **Copy** preserves the original text, including Markdown. Attachment-only prompts have no text to copy.
- Choose **⋯ → Bookmark color** to show eight swatches below the bookmark. The checkmark shows the current color. The reset arrow clears it. Colors adjust for contrast when you switch themes.
- Filter by **Prompts** or **Responses**. Open **⋯** beside the filters to sort, switch to compact view, or select multiple bookmarks. In **Manual** order, drag the six-dot handle to reorder bookmarks within the pinned or unpinned group.

## Keyboard shortcuts

| Action | macOS | Windows and Linux |
|---|---|---|
| Toggle Bookmarks side panel | `Ctrl+Cmd+K` | `Ctrl+Shift+K` |
| Bookmark latest response | `Ctrl+Cmd+J` | `Ctrl+Shift+J` |
| Bookmark latest prompt | `Ctrl+Cmd+H` | `Ctrl+Shift+H` |
| Previous bookmark | `Ctrl+Cmd+↑` | `Ctrl+Shift+Page Up` |
| Next bookmark | `Ctrl+Cmd+↓` | `Ctrl+Shift+Page Down` |

Previous and Next follow conversation order across all bookmarks in the session, even when the panel is filtered or closed.

Search for `bookmark` in **Settings → Shortcuts → Session** to change bindings. The latest-message shortcuts work independently of the pointer position.

## Storage

OpenCode stores bookmarks locally. Previews and custom titles can contain sensitive text. When OpenCode confirms that a message or session was deleted, the plugin removes its bookmarks.

## Building from source

Use Node.js 22.13 or newer and npm. Run `npm ci` and `npm run build`. Run `npm run check` and `npm test` to check the plugin.

Run `npm run test:package` to verify that a rebuild excludes obsolete files from the archive. Run `npm run test:desktop` to check the interface against OpenCode Desktop 2.6.4 in temporary profiles with synthetic messages. On macOS the suite looks in `/Applications/OpenCode.app`. For another installation, set `OPENCODE_DESKTOP` to the absolute path of the Desktop executable.

When releasing new readers, run `npm run build:readers` with Zig and `unzip` (`tar` on Windows), then `npm run test:native`. This updates `native/readers.json`. Build the plugin with those checksums and attach the six files in `release/<tag>/bin/` individually to the matching GitHub release.
