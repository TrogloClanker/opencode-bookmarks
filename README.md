# ![Bookmarks for OpenCode Desktop](./assets/bookmarks-banner.webp)

Save prompts and responses, then jump back to them from the right panel. OpenCode stores bookmarks locally for each session.

Bookmarks **2.0.1** supports **OpenCode Desktop 2.6.3 and 2.6.4**. The banner shows v1.

## Install

> [!TIP]
> An AI assistant with local file access can install the plugin for you.

1. Extract the `opencode-response-bookmarks` ZIP or TGZ from [GitHub Releases](https://github.com/TrogloClanker/opencode-bookmarks/releases) to a permanent folder.
2. Find the folder containing `package.json` and `gui/plugin.toml`. Add its absolute path to `plugins` in `~/.config/opencode/opencode.json` or `opencode.jsonc`. Keep existing entries.

   ```json
   {
     "plugins": ["/absolute/path/to/opencode-response-bookmarks"]
   }
   ```

3. Enable **Bookmarks** in OpenCode. Only the optional v1 reader uses network and process permissions.

<a name="desktop-smoke-test"></a>

## Using bookmarks

- Right-click a prompt or completed response to bookmark it, or click the bookmark icon beside **Copy** on responses.
- Open **+ → Bookmarks** in the right panel or **More → Bookmarks** in narrow windows.
- Select a bookmark to jump to the message, or click the eye to read it in the panel.
- Use **⋯** on a bookmark to rename, pin, color, copy or remove it.
- Use **⋯** beside the filters to sort or select multiple bookmarks.

Deleting a message or session also removes its bookmarks.

## Import v1 bookmarks (optional)

**v2.x updates** keep your bookmarks in the same OpenCode profile. No import or reader download is needed.

1. Open the command palette (**Search everything**) with `Cmd+K` on macOS or `Ctrl+K` on Windows and Linux.
2. Type `import v1` and select **Import v1 bookmarks**.
3. Choose an import method.
   - **Read from this computer → Download and run** reads the old database locally (Desktop 2.6.4+).
   - **Use JSON backup** lets you paste a v1 export offline (also works on 2.6.3).
4. Review the counts and select **Import**. Existing bookmarks keep their edits.

## Keyboard shortcuts

| Action | macOS | Windows and Linux |
|---|---|---|
| Toggle Bookmarks panel | `Ctrl+Cmd+K` | `Ctrl+Shift+K` |
| Bookmark latest response | `Ctrl+Cmd+J` | `Ctrl+Shift+J` |
| Bookmark latest prompt | `Ctrl+Cmd+H` | `Ctrl+Shift+H` |
| Previous bookmark | `Ctrl+Cmd+↑` | `Ctrl+Shift+Page Up` |
| Next bookmark | `Ctrl+Cmd+↓` | `Ctrl+Shift+Page Down` |

To customize shortcuts, search for `bookmark` in **Settings → Shortcuts → Session**.

## Building from source

With Node.js 22.13+ and npm, run `npm ci` then `npm run build`. Install the project folder as above.
