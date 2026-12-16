import type { MountedSession, Persisted, Toasts } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { ordered, type View } from "./order"

export const bookmarkColors = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"] as const
export type BookmarkColor = typeof bookmarkColors[number]

const BookmarkSchema = Schema.Struct({
  server: Schema.String,
  sessionID: Schema.String,
  sessionTitle: Schema.String,
  kind: Schema.Literals(["prompt", "response"]),
  messageID: Schema.String,
  partID: Schema.String,
  preview: Schema.String,
  title: Schema.String,
  color: Schema.optionalKey(Schema.Literals(bookmarkColors)),
  pinned: Schema.optionalKey(Schema.Boolean),
  manualPosition: Schema.optionalKey(Schema.Number),
  messageCreatedAt: Schema.Number,
  savedAt: Schema.Number,
})
export type Bookmark = typeof BookmarkSchema.Type
export type BookmarkKind = Bookmark["kind"]
export const LibrarySchema = Schema.Struct({ items: Schema.Array(BookmarkSchema) })
type Library = typeof LibrarySchema.Type
type Storage = Pick<Persisted<Library, Library>, "value" | "set">
export const undoDuration = 5000

// Tabs can be closed and sessions can move. Only the server and session ID
// identify the conversation throughout its lifetime.
export function inSession(item: Bookmark, session: MountedSession) {
  return item.server === session.server.id && item.sessionID === session.id
}

export function keyOf(item: Pick<Bookmark, "server" | "sessionID" | "partID">) {
  return JSON.stringify([item.server, item.sessionID, item.partID])
}

type Removal = {
  items: Bookmark[]
  dismiss: () => void
}

export class Bookmarks {
  private readonly removed = new Set<Removal>()
  private readonly saveUndos = new Map<string, () => void>()

  constructor(private readonly store: Storage, private readonly toasts: Toasts) {}

  get items() {
    return this.store.value.items
  }

  forSession(session: MountedSession) {
    return this.items.filter(item => inSession(item, session))
  }

  find(key: string) {
    return this.items.find(item => keyOf(item) === key)
  }

  private offerUndo(title: string, description: string, undo: () => void, onDismiss: () => void) {
    let active = true
    const expires = Date.now() + undoDuration
    const dismiss = () => {
      if (!active) return
      active = false
      clearTimeout(timer)
      onDismiss()
      toast.dismiss()
    }
    const run = () => {
      if (!active || Date.now() >= expires) return
      dismiss()
      undo()
    }
    const toast = this.toasts.show({
      title, description, duration: undoDuration, actions: [{ label: "Undo", run }],
    })
    const timer = setTimeout(dismiss, undoDuration)
    return dismiss
  }

  toggle(item: Bookmark, notify = false) {
    const key = keyOf(item)
    if (this.find(key)) return this.remove(key)
    this.saveUndos.get(key)?.()
    this.add(item)
    if (!notify) return

    // A replacement with the same key belongs to a different save.
    const { savedAt } = item
    const dismiss = this.offerUndo(
      item.kind === "prompt" ? "Prompt bookmarked" : "Response bookmarked",
      item.preview,
      () => this.discard(entry => keyOf(entry) === key && entry.savedAt === savedAt),
      () => this.saveUndos.delete(key),
    )
    this.saveUndos.set(key, dismiss)
  }

  add(item: Bookmark) {
    const key = keyOf(item)
    // Include pending removals so adding a bookmark can't claim an Undo slot.
    let last = -1
    for (const other of this.candidates()) {
      if (other.server === item.server && other.sessionID === item.sessionID && other.manualPosition !== undefined) {
        last = Math.max(last, other.manualPosition)
      }
    }
    this.cancelRestores(entry => keyOf(entry) === key)
    this.insert([last < 0 ? item : { ...item, manualPosition: last + 1 }])
  }

  private insert(items: readonly Bookmark[]) {
    const existing = new Set(this.items.map(keyOf))
    const additions = items.filter(item => !existing.has(keyOf(item)))
    if (!additions.length) return
    this.store.set({ items: [...additions, ...this.items].sort((a, b) => b.savedAt - a.savedAt) })
  }

  rename(key: string, title: string) {
    const name = title.trim()
    this.change(item => keyOf(item) === key && item.title !== name ? { ...item, title: name } : item)
  }

  setColor(key: string, color: BookmarkColor | undefined) {
    this.setColors(new Set([key]), color)
  }

  setColors(keys: ReadonlySet<string>, color: BookmarkColor | undefined) {
    this.change(item => {
      if (!keys.has(keyOf(item)) || item.color === color) return item
      const { color: _previous, ...rest } = item
      return color ? { ...rest, color } : rest
    })
  }

  togglePin(key: string) {
    this.change(item => keyOf(item) === key ? { ...item, pinned: !item.pinned } : item)
  }

  private change(edit: (item: Bookmark) => Bookmark, includePending = false) {
    const current = this.items
    const items = current.map(edit)
    if (items.some((item, index) => item !== current[index])) this.store.set({ items })
    if (includePending) {
      for (const pending of this.removed) pending.items = pending.items.map(edit)
    }
  }

  private savePositions(positions: Map<string, number>) {
    this.change(item => {
      const position = positions.get(keyOf(item))
      return position === undefined || position === item.manualPosition ? item : { ...item, manualPosition: position }
    }, true)
  }

  startManual(session: MountedSession, previous: View["sort"]) {
    const items = this.candidates().filter(item => inSession(item, session))
    if (!items.some(item => item.manualPosition === undefined)) return
    const sort = items.some(item => item.manualPosition !== undefined) ? "manual" : previous
    const rows = ordered(items, sort, session)
    this.savePositions(new Map(rows.map((item, index) => [keyOf(item), index])))
  }

  // Move to the target's slot. Only permute the slots of visible peers. Hidden,
  // pinned (or unpinned) and temporarily removed entries retain their positions.
  move(session: MountedSession, filter: View["filter"], key: string, target: string) {
    const item = this.find(key)
    if (!item || !inSession(item, session) || key === target) return
    this.startManual(session, "manual")
    const peers = ordered(this.forSession(session), "manual", session).filter(row =>
      !!row.pinned === !!item.pinned && (filter === "all" || row.kind === filter))
    const ids = peers.map(keyOf)
    const from = ids.indexOf(key)
    const to = ids.indexOf(target)
    if (from < 0 || to < 0) return
    ids.splice(from, 1)
    ids.splice(to, 0, key)
    this.savePositions(new Map(ids.map((id, i) => [id, peers[i].manualPosition!])))
  }

  sessionRenamed(server: string, sessionID: string, title: string) {
    const sessionTitle = title || "Untitled session"
    this.change(item => item.server === server && item.sessionID === sessionID && item.sessionTitle !== sessionTitle
      ? { ...item, sessionTitle } : item, true)
  }

  remove(key: string) {
    this.removeWhere(item => keyOf(item) === key)
  }

  removeAll(session: MountedSession, confirmed = this.forSession(session)) {
    // Keep bookmarks added or saved again while the confirmation was open.
    const selected = new Map(confirmed.map(item => [keyOf(item), item.savedAt]))
    this.removeWhere(item => inSession(item, session) && selected.get(keyOf(item)) === item.savedAt)
  }

  private discard(matches: (item: Bookmark) => boolean) {
    const kept: Bookmark[] = []
    const items: Bookmark[] = []
    for (const item of this.items) {
      if (matches(item)) {
        this.saveUndos.get(keyOf(item))?.()
        items.push({ ...item })
      } else kept.push(item)
    }
    if (items.length) this.store.set({ items: kept })
    return items
  }

  // Only explicit removals offer a restore, once for the whole batch.
  private removeWhere(matches: (item: Bookmark) => boolean) {
    const items = this.discard(matches)
    if (!items.length) return
    const dismiss = this.offerUndo(
      items.length === 1 ? "Bookmark removed" : `${items.length} bookmarks removed`,
      items.length === 1 ? items[0].title || items[0].preview : items[0].sessionTitle,
      () => this.insert(batch.items),
      () => this.removed.delete(batch),
    )
    const batch = { items, dismiss }
    this.removed.add(batch)
  }

  private cancelRestores(matches: (item: Bookmark) => boolean) {
    for (const batch of this.removed) {
      batch.items = batch.items.filter(item => !matches(item))
      if (!batch.items.length) batch.dismiss()
    }
  }

  // Include pending removals in a revert check so Undo cannot revive a deleted message.
  candidates() {
    return [...this.items, ...Array.from(this.removed).flatMap(batch => batch.items)]
  }

  forget(server: string, sessionID: string, messageID?: string) {
    const matches = (item: Bookmark) =>
      item.server === server && item.sessionID === sessionID && (!messageID || item.messageID === messageID)
    this.cancelRestores(matches)
    this.discard(matches)
  }

  dispose() {
    for (const dismiss of this.saveUndos.values()) dismiss()
    for (const batch of this.removed) batch.dismiss()
  }
}
