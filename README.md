# ![Bookmarks for OpenCode Desktop](./assets/bookmarks-banner.webp)

Save prompts and responses, then jump back to them from the right panel. Each session keeps its own bookmarks, even after you close the tab.

Tested with **OpenCode Desktop 2.5.1 on macOS**.

## Install

> [!TIP]
> If your AI assistant can edit local files, give it the path to the downloaded archive and ask, “Install this plugin for OpenCode Desktop. Keep my existing settings and plugins.”

1. Extract the release ZIP or TGZ to a permanent location. Find the folder containing `package.json` and `dist/gui-experimental.cjs`.
2. Add that folder’s absolute path to the `plugins` list in your global `~/.config/opencode/opencode.json` or `opencode.jsonc`. Keep any existing entries.

   ```json
   {
     "plugins": ["/absolute/path/to/opencode-response-bookmarks"]
   }
   ```

3. Open a session and choose **+ → Bookmarks** in the right panel, or run **Toggle Bookmarks** from the command palette.

To build from source, run `npm ci` and `npm run build` in the project root. Use that folder in step 2.

<a name="desktop-smoke-test"></a>

## Using bookmarks

- Hover over a prompt or response and click the bookmark icon. Click the filled icon to remove it. **Undo** is available for five seconds.
- Select a bookmark to jump to the original message. Use the bookmark’s **⋯** menu to rename it, pin it, change its color, or copy the original text.
- Filter by **Prompts** or **Responses**. Open **⋯** beside the filters to sort, switch to compact view, or select multiple bookmarks. Choose **Manual** to drag bookmarks into order.

## Keyboard shortcuts

| Action | macOS | Windows and Linux |
|---|---|---|
| Toggle Bookmarks | `Ctrl+Cmd+K` | `Ctrl+Shift+K` |
| Bookmark latest response | `Ctrl+Cmd+J` | `Ctrl+Shift+J` |
| Bookmark latest prompt | `Ctrl+Cmd+H` | `Ctrl+Shift+H` |
| Previous bookmark | `Ctrl+Cmd+↑` | `Ctrl+Shift+Page Up` |
| Next bookmark | `Ctrl+Cmd+↓` | `Ctrl+Shift+Page Down` |

Previous and Next follow conversation order across all bookmarks in the session, even when the panel is filtered or closed.

Search for `bookmark` in **Settings → Shortcuts → Session** to change bindings or assign a shortcut to **Bookmark hovered message**.

## Storage

OpenCode stores bookmarks locally. Previews and custom titles can contain sensitive text. When OpenCode confirms that a message or session was deleted, the plugin removes its bookmarks.
