<h1 align="center">Bookmarks for OpenCode Desktop</h1>

<p align="center">
  Save prompts and responses as you go.<br>
  Jump back to a message or read a past answer in the side panel with full Markdown formatting.
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#keyboard-shortcuts">Keyboard shortcuts</a> ·
  <a href="#import-v1-bookmarks-optional">Import from v1</a>
</p>

<p align="center">
  <img src="./assets/bookmarks-panel.webp" width="500" alt="The Bookmarks panel with color-coded messages and View full message highlighted in a bookmark’s menu">
</p>

<a name="desktop-smoke-test"></a>
<a name="using-bookmarks"></a>

## How it works

Right-click a prompt or a completed response and choose **Bookmark prompt** or **Bookmark response**. On responses, you can also click the **bookmark** icon beside **Copy**.

Open **+ → Bookmarks** in the right panel, or **More → Bookmarks** in a narrow window. Click a bookmark to jump to the original message, or click the **eye** icon to read it without losing your place.

<details open>
<summary><strong>View full message</strong></summary>

Responses keep their headings, tables and code blocks. **Copy** gives you the original Markdown. Prompts appear as typed.

<img src="./assets/bookmark_message.webp" width="447" alt="A bookmarked response showing a TypeScript function that removes duplicate tags and a table of inputs and outputs">

</details>

<details>
<summary><strong>Pin, rename or copy</strong></summary>

Open **⋯** on a bookmark to pin it to the top, give it a name or copy the original text.

![A bookmark’s menu with View full message, Copy response, Pin, Rename, Bookmark color and Remove](./assets/bookmark_options.webp)

</details>

<details>
<summary><strong>Bookmark colors</strong></summary>

Choose **⋯ → Bookmark color** on a bookmark and pick one of eight colors to make the message stand out.

![The eight bookmark colors with green selected](./assets/color_selection.webp)

</details>

<details>
<summary><strong>Filter and sort</strong></summary>

Filter by **Prompts** or **Responses**. To set your own order, choose **⋯ → Manual** beside the filters and drag the handles.

![The panel menu with Newest saved selected and options for conversation order and manual sorting](./assets/bookmarks_menu_01.webp)

</details>

<details>
<summary><strong>Compact view</strong></summary>

Turn on **Compact view** in the panel menu to fit more bookmarks on screen.

![Five single-line bookmarks with an eye icon beside each menu](./assets/compact_mode.webp)

</details>

<details>
<summary><strong>Select multiple bookmarks</strong></summary>

Choose **⋯ → Select bookmarks** beside the filters. Check the entries you want, then choose **Color** or **Remove**.

![Two bookmarks selected, with Color, Remove and Done buttons](./assets/bookmark_multi_selection.webp)

</details>

OpenCode stores bookmarks locally for each session. Previews and custom titles can contain text from your conversations. Deleting a message or session also removes its bookmarks.

## Keyboard shortcuts

| Action | macOS | Windows / Linux |
|---|---|---|
| Toggle the panel | <kbd>Ctrl</kbd> <kbd>Cmd</kbd> <kbd>K</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>K</kbd> |
| Bookmark latest response | <kbd>Ctrl</kbd> <kbd>Cmd</kbd> <kbd>J</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>J</kbd> |
| Bookmark latest prompt | <kbd>Ctrl</kbd> <kbd>Cmd</kbd> <kbd>H</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>H</kbd> |
| Previous bookmark | <kbd>Ctrl</kbd> <kbd>Cmd</kbd> <kbd>↑</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Page Up</kbd> |
| Next bookmark | <kbd>Ctrl</kbd> <kbd>Cmd</kbd> <kbd>↓</kbd> | <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Page Down</kbd> |

**Previous** and **Next** follow conversation order, even when the panel is filtered or closed. To change a shortcut, search for `bookmark` in **Settings → Shortcuts → Session**.

## Install

[Bookmarks v2.0.2](https://github.com/TrogloClanker/opencode-bookmarks/releases/tag/v2.0.2) supports **OpenCode Desktop 2.6.x** on macOS, Windows and Linux, starting with **2.6.3** for local sessions and **2.6.6** for [remote servers](#remote-servers). Tested with **2.6.6** on macOS.

> [!TIP]
> An AI assistant with local file access can install the plugin for you.

1. **Download the plugin** as a [ZIP](https://github.com/TrogloClanker/opencode-bookmarks/releases/download/v2.0.2/opencode-response-bookmarks-2.0.2.zip) or [TGZ](https://github.com/TrogloClanker/opencode-bookmarks/releases/download/v2.0.2/opencode-response-bookmarks-2.0.2.tgz) and extract it somewhere permanent. You only need one package.

2. **Update your config.** Find the folder containing `package.json` and `gui/plugin.toml`. Add its absolute path to `plugins` in `~/.config/opencode/opencode.json` or `opencode.jsonc`. Keep any existing entries.

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": [
       "/absolute/path/to/opencode-response-bookmarks"
     ]
   }
   ```

3. **Enable Bookmarks** in OpenCode. Only the [optional v1 reader](#import-v1-bookmarks-optional) uses the network and process permissions OpenCode requests.

In a session, choose **Bookmarks** in the right panel. If a tab is already open, click **+** first. In a narrow window, choose **More → Bookmarks**.

| With no tabs open | From the **+** menu |
|:---:|:---:|
| ![Empty right panel with Bookmarks at the bottom of the list](./assets/add_tab_01.webp) | ![The plus menu open next to a Context tab, with Bookmarks highlighted](./assets/add_tab_02.webp) |

### Remote servers

Use [OpenCode 2.6.6](https://github.com/anomalyco/opencode/releases/tag/v2.6.6) or later for both Desktop and `opencode serve`.

1. Follow steps 1 and 2 **on each server**. Add the plugin's absolute path on that machine to the config for the account running `opencode serve`.
2. Restart `opencode serve` and reconnect from Desktop. Enable **Bookmarks** when prompted for that server.

Bookmarks stay in your Desktop profile, separate for each server URL. They don't sync between devices.

## Import v1 bookmarks (optional)

If you’re already on **v2.x**, your bookmarks carry over automatically in the same OpenCode profile. You can skip the import.

1. Open the command palette (**Search everything**) with <kbd>Cmd</kbd> <kbd>K</kbd> on macOS or <kbd>Ctrl</kbd> <kbd>K</kbd> on Windows and Linux.
2. Type `import v1` and select **Import v1 bookmarks**.
3. Choose an import method.
   - **Read from this computer → Download and run** (Desktop 2.6.4+) downloads the reader for your platform and reads your local v1 bookmarks.
   - **Use JSON backup** works offline on all supported versions. Paste the contents of a v1 export.
4. Review the counts and select **Import**. The plugin skips duplicates and keeps your edits to existing bookmarks.

## Building from source

With Node.js 22.13+ and npm, run `npm ci` and then `npm run build`. Follow the [installation steps](#install) starting at step 2, using the project folder as the plugin path.

Run `npm run test:remote` to check persistence and isolation with two temporary local servers. Set `OPENCODE_DESKTOP` and `OPENCODE_CLI` to the absolute executable paths if OpenCode isn't installed in the default macOS location.
