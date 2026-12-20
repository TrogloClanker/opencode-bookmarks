import { keyOf, type Bookmarks } from "./bookmarks"
import { latest, previewHint, resolveTurn } from "./messages"
import { conversation, type Navigation } from "./navigation"

export function bindings(mac: boolean) {
  const prefix = mac ? "ctrl+mod+" : "ctrl+shift+"
  return {
    toggle: prefix + "k",
    response: prefix + "j",
    prompt: prefix + "h",
    previous: prefix + (mac ? "up" : "pageup"),
    next: prefix + (mac ? "down" : "pagedown"),
  }
}

function unfinishedFence(text: string) {
  let open = ""
  for (const match of text.matchAll(/^[ \t]*(`{3,}|~{3,})(.*)$/gm)) {
    const marker = match[1]
    if (!open) open = marker
    else if (marker.startsWith(open) && !match[2].trim()) open = ""
  }
  return !!open
}

// Desktop puts the plugin footer 4pt below the response (timeline/tail.rs).
// Older responses end at Copy. The latest one keeps 45pt for status and offsets
// Copy by the final Markdown block's spacing (parts.rs and rhythm.rs).
function copyOffset(turn: TurnSummary, last: boolean) {
  const footerGap = 4
  if (!last) return 20 + footerGap
  const text = turn.text.trimEnd()
  const line = text.slice(text.lastIndexOf("\n") + 1).trim()
  const lane = 45 + footerGap
  if (/^(?:`{3,}|~{3,})$/.test(line)) return lane - 24
  if (line.endsWith("```") || line.endsWith("~~~") || unfinishedFence(text) ||
      line.startsWith("|") || ["---", "***", "___"].includes(line) ||
      (line.startsWith("![") && line.endsWith(")"))) return lane - 8
  if (/^#(?:\s|$)/.test(line)) return lane - 12
  if (/^#{3,6}(?:\s|$)/.test(line)) return lane - 10
  return lane - 11
}

export function registerActions(ctx: WindowContext, ui: UiLibrary, library: Bookmarks, nav: Navigation) {
  const { Timeline, Layout, Toast, Sessions, Dialog, App, Server } = ctx.services
  const keys = bindings(App.Platform === "macos")
  // Share the measured Copy layout across Desktop 2.6.x patch releases.
  const supportsInlineFooter = /^2\.6\.\d+(?:[-+].+)?$/.test(App.Version)
  const tab = "bookmarks"
  const pending = new Map<string, () => boolean>()
  const changed = ctx.CreateSignal()
  let cached: { sid: string; turns: TurnSummary[]; positions: Map<string, number> } | undefined
  function invalidate() { cached = undefined; changed.Fire() }
  Timeline.Changed.Connect(invalidate)
  Sessions.RoutedChanged.Connect(() => { pending.clear(); invalidate() })
  ctx.Disposing.Connect(() => pending.clear())
  Server.OnEvent("session.", { server: "*" }).Connect(e => {
    if (e.type !== "session.deleted" && e.type !== "session.revert.committed") return
    const s = Sessions.Routed()
    if (s && s.serverId === e.serverId && s.id === e.data?.sessionID) {
      pending.clear()
      invalidate()
    }
  })

  function timeline(sid: string) {
    changed.Version()
    if (!cached || cached.sid !== sid) {
      const turns = Timeline.Turns(sid)
      const positions = new Map<string, number>()
      turns.forEach((turn, i) => positions.set(turn.messageId, i))
      cached = { sid, turns, positions }
    }
    return cached
  }

  function turnAt(sid: string, mid: string) {
    const { turns, positions } = timeline(sid)
    const i = positions.get(mid)
    return i === undefined ? undefined : turns[i]
  }

  function lookup(sid: string, mid: string) {
    const s = conversation(ctx)
    if (s && s.id === sid) return library.forMessage(s, mid)
  }

  async function toggle(sid: string, mid: string, notify = false, role?: string) {
    const s = conversation(ctx)
    if (!s || s.id !== sid) return
    if (pending.has(mid)) return
    const existing = library.forMessage(s, mid)
    if (existing) return library.remove(keyOf(existing))
    let turn = turnAt(sid, mid)
    // An assistant context menu can provide an exact step rather than the turn anchor.
    if (!turn && role === "assistant") {
      turn = { id: mid, role, messageId: mid, text: "", steps: 1, completed: true, timestamp: 0 }
    }
    if (!turn || !turn.completed) return void Toast.Info("Wait for this message to finish loading.")
    const before = library.forSession(s)
    const here = nav.active(s)
    const current = () => here() && pending.get(mid) === here
    pending.set(mid, here)
    try {
      const item = await resolveTurn(Server, s, turn, current)
      if (!current()) return
      if (!item) return void Toast.Error("Couldn’t load the original message. Try again when connected.")
      // Older saves can lack an anchor. Verify the actual final part before
      // toggling it, and never undo a save made while the read was in flight.
      const key = keyOf(item)
      const saved = before.find(b => b.partID === item.partID)
      if (saved) {
        if (library.isCurrent(saved)) library.remove(key)
        return
      }
      library.add(item, notify)
    } catch {
      if (current()) Toast.Error("Couldn’t bookmark this message. Try again.")
    } finally {
      if (pending.get(mid) === here) pending.delete(mid)
    }
  }

  function responseButton(view: View, sid: string, turn: TurnSummary, next?: TurnSummary, top?: number) {
    const mid = turn.messageId
    const s = conversation(ctx)
    const exact = s?.id === sid && library.forMessage(s, mid)
    const hint = !exact && s?.id === sid && previewHint(library.forSession(s), turn, next)
    const saved = !!(exact || hint)
    const label = exact ? "Remove response bookmark" : hint ? "Toggle response bookmark" : "Bookmark response"
    // Copy starts 2pt left of the footer. The narrow 16pt margin leaves 14pt
    // for the bookmark. The space after Copy belongs to the timing details.
    const narrow = top !== undefined && Layout.Narrow()
    const pin = top === undefined ? undefined : { left: narrow ? -16 : -24, top }
    const size = pin ? 20 : 24
    const iconSize = pin ? 14 : 16
    const icon = saved
      ? ui.icon("bookmark-filled", { size: iconSize, color: pin ? "icon-strong" : "icon-base" })
      : ui.icon("bookmark", {
          size: iconSize, color: "icon-weak", opacity: view.dark ? 0.75 : 0.85,
          hoverGroupColor: "icon-strong",
        })
    return ui.row({
      key: "bookmark-" + mid, label, help: label, onPress: () => toggle(sid, mid),
      role: "button", focusable: true, helpSide: pin ? "top" : "bottom", pin,
      w: narrow ? 14 : size, h: size, center: true, radius: pin ? 4 : 6, selected: !pin && saved,
      hoverGroup: !saved, hover: "surface-hover", press: "surface-press", hoverTransition: "instant",
    }, [icon])
  }

  ctx.AddSlot({
    // Keep the response button before other plugin footers, beside Copy.
    at: "session.message.footer", id: "bookmark-response", order: -100,
    render(view, { sessionId, messageId, completed }) {
      if (!sessionId || !messageId || completed === false) return null
      const { turns, positions } = timeline(sessionId)
      const i = positions.get(messageId)
      if (i === undefined) return null
      const reply = turns[i]
      if (reply?.role !== "assistant" || !reply.completed || !reply.text.trim()) return null
      const inline = supportsInlineFooter && ctx.services.I18n.Direction() === "ltr"
      const top = inline ? -copyOffset(reply, i === turns.length - 1) : undefined
      return ui.row(inline ? { h: 0, w: "full" } : { align: "center" }, [
        responseButton(view, sessionId, reply, turns[i + 1], top),
      ])
    },
  })
  for (const role of ["user", "assistant"]) {
    const kind = role === "user" ? "prompt" : "response"
    for (const remove of [false, true]) {
      ctx.AddMenuItem({
        menu: "session.message", id: (remove ? "remove-" : "bookmark-") + kind,
        icon: remove ? "opencode-response-bookmarks:bookmark-filled" : "opencode-response-bookmarks:bookmark",
        title: remove ? "Remove bookmark" : "Bookmark " + kind,
        when: (_, m) => !!m && m.role === role && !!lookup(m.sessionId, m.messageId) === remove &&
          (role !== "user" || !!turnAt(m.sessionId, m.messageId)),
        run: (_, m) => {
          if (m && !!lookup(m.sessionId, m.messageId) === remove) void toggle(m.sessionId, m.messageId, true, role)
        },
      })
    }
  }

  function command(id: string, title: string, bind: string, run: () => unknown) {
    ctx.AddCommand({
      id, title, section: "session", group: "Bookmarks", bind, editable: true, requiresSession: true,
      hidden: id === "previous" || id === "next",
      run() {
        if (Dialog.AnyOpen() || !Sessions.Routed()) return false
        if (Layout.RegionFocused() && Layout.PanelState(tab) !== "visible" && id !== "toggle") return false
        return run()
      },
    })
  }
  ctx.AddMenuItem({
    menu: "session.panel", id: "open-bookmarks", title: "Bookmarks", icon: "opencode-response-bookmarks:bookmark",
    keybind: "opencode-response-bookmarks.toggle", order: 100,
    when: sid => !!sid && !Layout.Narrow(),
    opened: sid => Layout.PanelState(tab, sid) !== "closed",
    run: sid => Layout.OpenPanel(tab, { sessionId: sid }),
  })
  command("toggle", "Toggle Bookmarks", keys.toggle, () => {
    if (Layout.Narrow()) return false
    if (Layout.PanelState(tab) === "visible") Layout.HidePanel(tab)
    else Layout.OpenPanel(tab)
  })
  for (const kind of ["response", "prompt"] as const) {
    command("latest-" + kind, "Bookmark latest " + kind, keys[kind], () => {
      const s = conversation(ctx)
      if (!s) return false
      const target = latest(timeline(s.id).turns, kind)
      if (target) return toggle(s.id, target.messageId, true)
      Toast.Info("No " + kind + " to bookmark yet.")
    })
  }
  command("previous", "Previous bookmark", keys.previous, () => nav.step(-1))
  command("next", "Next bookmark", keys.next, () => nav.step(1))
}
