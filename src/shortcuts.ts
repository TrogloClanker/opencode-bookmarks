import { Command, type Context, type MountedSession } from "@opencode/plugin/gui"
import type { Bookmark, Bookmarks } from "./bookmarks"
import { latestBookmark } from "./messages"

export function bookmarkBindings(ctx: Context) {
  const mac = ctx.desktop?.os === "macos"
  const prefix = mac ? "ctrl+meta+" : "ctrl+shift+"
  return {
    toggle: prefix + "k",
    response: prefix + "j",
    prompt: prefix + "h",
    previous: prefix + (mac ? "arrowup" : "pageup"),
    next: prefix + (mac ? "arrowdown" : "pagedown"),
  }
}

// Use the browser and terminal plugins' own shortcut scopes. The chat
// composer should keep focus and its draft when a shortcut runs.
export function shortcutBlocked(ctx: Context) {
  return ctx.dialogs.active() || !!document.activeElement?.closest(
    '.ocbm-editor, .ocbm-colors, [role="menu"], .xterm, [data-component="terminal"], #browser-panel, [data-browser-popup]',
  )
}

export function registerQuickBookmarks(
  ctx: Context, library: Bookmarks, hovered: (session: MountedSession) => Bookmark | undefined,
) {
  const keys = bookmarkBindings(ctx)
  for (const target of ["response", "prompt", "hovered"] as const) {
    const hover = target === "hovered"
    ctx.add(Command, {
      id: hover ? "hovered" : `latest-${target}`,
      title: hover ? "Bookmark hovered message" : `Bookmark latest ${target}`,
      section: "session",
      group: "Bookmarks",
      editable: true,
      // Hover only makes sense from a keybind, which the user assigns in Settings.
      ...(hover ? { hidden: true as const } : { bind: keys[target] }),
      get enabled() {
        return !!ctx.sessions.current()
      },
      run() {
        const session = ctx.sessions.current()
        if (!session || shortcutBlocked(ctx)) return false
        const item = hover ? hovered(session) : latestBookmark(session, target)
        if (!item) {
          ctx.toast.show({
            title: hover ? "Hover over a prompt or response to bookmark it." : `No ${target} to bookmark yet.`,
          })
          return
        }
        library.toggle(item, true)
      },
    })
  }
}
