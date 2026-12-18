import { inSession, keyOf, type Bookmarks } from "./bookmarks"
import { conversationOrder } from "./order"
import { attachmentNames, matchTurn, original, readMessage } from "./messages"
import type { Bookmark, Conversation } from "./model"

export const viewMessageLabel = "View full message"

export function conversation(ctx: WindowContext): Conversation | undefined {
  const session = ctx.services.Sessions.Routed()
  if (!session) return
  const { id, serverId, title } = session
  return { id, serverId, title, order: () => ctx.services.Timeline.Turns(id).map(t => t.messageId) }
}

export function navigation(ctx: WindowContext, library: Bookmarks) {
  const { Sessions, Server, Timeline, Toast } = ctx.services
  let visit = 0
  let nextJump = 0
  let nextCopy = 0
  let last: Bookmark | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let loading: ToastHandle | undefined
  const details = ctx.CreateSignal()
  let reader: { item: Bookmark; text: string; attachments: string[] } | undefined
  function closeReader() {
    nextCopy++
    if (reader) {
      reader = undefined
      details.Fire()
    }
  }
  function stop() {
    nextJump++
    if (timer !== undefined) clearTimeout(timer)
    loading?.Dismiss()
    loading = undefined
  }
  function reset() {
    visit++
    closeReader()
    last = undefined
    stop()
  }
  Sessions.RoutedChanged.Connect(reset)
  ctx.Disposing.Connect(reset)

  function active(s: Conversation) {
    const current = visit
    return () => {
      const now = Sessions.Routed()
      return current === visit && now?.id === s.id && now.serverId === s.serverId
    }
  }

  async function read(item: Bookmark, mode: "view" | "copy", fromToast = false) {
    const s = conversation(ctx)
    if (!s || !inSession(item, s)) return
    const here = active(s)
    const request = ++nextCopy
    const result = await readMessage(Server, item.server, item.sessionID, item.messageID)
    if (!here() || request !== nextCopy || !library.isCurrent(item)) return
    if (result.status !== "ok") {
      if (result.status !== "unknown") {
        library.forget(item.server, item.sessionID, result.status === "message" ? item.messageID : undefined)
        Toast.Info("Original deleted. Bookmark removed.")
      } else Toast.Error("Couldn’t load the original. Check your connection.")
      return
    }
    const text = original(result.source, item) ?? ""
    const attachments = item.kind === "prompt" ? attachmentNames(result.source) : []
    if (!text.trim() && (mode === "copy" || !attachments.length)) {
      if (attachments.length) return void Toast.Info("This prompt only contains attachments. There’s no text to copy.")
      return void Toast.Info(mode === "view" ? "The original message has no text to display." : "This message has no text to copy.")
    }
    if (mode === "view") {
      reader = { item, text, attachments }
      // On narrow screens OpenPanel replaces the session. A row action
      // already has the More drawer open and can render the reader in place.
      if (fromToast || !ctx.services.Layout.Narrow())
        ctx.services.Layout.OpenPanel("bookmarks", { sessionId: item.sessionID })
      details.Fire()
      return
    }
    ctx.services.System.CopyText(text)
    Toast.Success(item.kind === "prompt" ? "Prompt copied" : "Response copied")
  }

  function jump(item: Bookmark) {
    const s = conversation(ctx)
    if (!s || !inSession(item, s)) return
    stop()
    closeReader()
    last = item
    const generation = nextJump
    const here = active(s)
    const current = () => generation === nextJump && here() && library.isCurrent(item)
    const sid = item.sessionID
    const started = Date.now()
    let changed = started
    let startingCount = 0
    let observedCount = 0
    let first = ""
    let advanced = false
    let label = ""
    const fail = () => {
      stop()
      Toast.Show({ title: "Couldn’t reach this message", description: "Your bookmark is still saved. You can read the message in Bookmarks.",
        duration: 12, actions: [{ label: viewMessageLabel, run: () => { if (here()) void read(item, "view", true) } }] })
    }
    function seek() {
      if (generation !== nextJump) return
      if (!current()) return stop()
      first = Timeline.Turns(sid)[0]?.messageId ?? ""
      startingCount = observedCount = Sessions.Routed()?.messages ?? 0
      advanced = false
      changed = Date.now()
      // Ask for the exact saved step so a multi-step answer lands on its text.
      if (!Timeline.ScrollToMessage(sid, item.messageID, { highlight: true })) return fail()
      timer = setTimeout(check, 450)
    }
    function check() {
      if (generation !== nextJump) return
      if (!current()) return stop()
      const anchor = Timeline.ActiveMessage()
      const turns = Timeline.Turns(sid)
      if (anchor === item.messageID || (item.anchorID && anchor === item.anchorID) ||
        turns.some(t => t.messageId === item.messageID || t.messageId === item.anchorID)) return stop()
      const sourceTurn = turns.find((t, i) => t.role === "assistant" && t.timestamp <= item.messageCreatedAt &&
        item.messageCreatedAt < (turns[i + 1]?.timestamp || Infinity))
      if (sourceTurn && matchTurn([item], turns, sourceTurn.messageId)) return stop()
      // Prepending a page inside a long assistant turn replaces the first summary ID.
      // Compare loaded message counts as well, since the old ID can disappear entirely.
      const count = Sessions.Routed()?.messages ?? 0
      const oldest = turns[0]?.messageId ?? ""
      if (count > observedCount || (oldest && oldest !== first)) {
        advanced = true
        observedCount = Math.max(observedCount, count)
        first = oldest
        changed = Date.now()
      }
      const description = count ? count + " messages loaded" : "Looking for the original message"
      if (label !== description) {
        label = description
        const options: ToastSpec = { title: "Loading earlier messages…", description, persistent: true,
          actions: [{ label: "Stop retrying", run: () => { if (current()) stop() } }] }
        if (loading) loading.Update(options)
        else loading = Toast.Show(options)
      }
      const stalled = Date.now() - changed
      if (Date.now() - started > 75000 || stalled > 9000) return fail()
      if (advanced && count >= startingCount && stalled > 650) return seek()
      timer = setTimeout(check, 380)
    }
    seek()
  }

  function step(direction: -1 | 1) {
    const s = conversation(ctx)
    if (!s) return false
    const rows = conversationOrder(library.forSession(s), s)
    if (!rows.length) return false
    const old = last
    const index = old ? rows.findIndex(b => keyOf(b) === keyOf(old) && b.savedAt === old.savedAt) : -1
    const target = rows[index < 0 ? direction === 1 ? 0 : rows.length - 1 : index + direction]
    if (target) jump(target)
  }
  return {
    jump, step, active, closeReader,
    copy: (item: Bookmark) => read(item, "copy"),
    view: (item: Bookmark) => read(item, "view"),
    reader: () => { details.Version(); return reader },
  }
}
export type Navigation = ReturnType<typeof navigation>
