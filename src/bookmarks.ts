import type { Bookmark, BookmarkColor, Conversation, Library } from "./model"
import { ordered, type View } from "./order"

type Storage = { readonly value: Library; set(value: Library): void }
type Toasts = { show(options: { title: string; description: string; duration: number; actions: { label: string; run: () => void }[] }): { dismiss(): void } }
export const undoDuration = 5000

// Tabs can be closed and sessions can move. Only the server and session ID
// identify the conversation throughout its lifetime.
export function inSession(item: Bookmark, session: Conversation) {
  return item.server === session.serverId && item.sessionID === session.id
}

export function keyOf(item: Pick<Bookmark, "server" | "sessionID" | "partID">) {
  return JSON.stringify([item.server, item.sessionID, item.partID])
}

// Saving a message again gives it the same key but a new save time.
export function selectionOf(items: readonly Bookmark[]) {
  return new Map(items.map(item => [keyOf(item), item.savedAt]))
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

  forSession(session: Conversation) {
    return this.items.filter(item => inSession(item, session))
  }

  find(key: string) {
    return this.items.find(item => keyOf(item) === key)
  }

  isCurrent(item: Bookmark) {
    return this.find(keyOf(item))?.savedAt === item.savedAt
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

  add(item: Bookmark, notify = false) {
    const key = keyOf(item)
    // Another window may have saved the same part while its text was loading.
    if (this.find(key)) return
    this.saveUndos.get(key)?.()

    // Include pending removals so adding a bookmark can't claim an Undo slot.
    let last = -1
    for (const other of this.candidates()) {
      if (other.server === item.server && other.sessionID === item.sessionID && other.manualPosition !== undefined) {
        last = Math.max(last, other.manualPosition)
      }
    }
    this.cancelRestores(entry => keyOf(entry) === key)
    this.insert([last < 0 ? item : { ...item, manualPosition: last + 1 }])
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

  newBookmarks(items: readonly Bookmark[]) {
    const known = new Set(this.items.map(keyOf))
    return items.filter(item => {
      const key = keyOf(item)
      if (known.has(key)) return false
      known.add(key)
      return true
    })
  }

  import(items: readonly Bookmark[]) {
    const additions = this.newBookmarks(items)
    for (const item of additions) {
      const key = keyOf(item)
      this.cancelRestores(entry => keyOf(entry) === key)
    }
    this.insert(additions)
    return additions.length
  }

  private insert(additions: readonly Bookmark[]) {
    if (!additions.length) return
    this.store.set({ items: [...additions, ...this.items].sort((a, b) => b.savedAt - a.savedAt) })
  }

  rename(key: string, title: string) {
    const name = title.trim()
    this.change(item => keyOf(item) === key && item.title !== name ? { ...item, title: name } : item)
  }

  setColors(confirmed: readonly Bookmark[], color: BookmarkColor | undefined) {
    const selected = selectionOf(confirmed)
    this.change(item => {
      if (selected.get(keyOf(item)) !== item.savedAt || item.color === color) return item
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

  startManual(session: Conversation, previous: View["sort"]) {
    const items = this.candidates().filter(item => inSession(item, session))
    // Merging two saved lists can give different bookmarks the same slot.
    // Renumber only this session, in its existing order, before moving rows.
    const positions = new Set(items.map(item => item.manualPosition))
    positions.delete(undefined)
    if (positions.size === items.length) return
    const sort = positions.size ? "manual" : previous
    const rows = ordered(items, sort, session)
    this.savePositions(new Map(rows.map((item, index) => [keyOf(item), index])))
  }

  // Move to the target's slot. Only permute the slots of visible peers. Hidden,
  // pinned (or unpinned) and temporarily removed entries retain their positions.
  move(session: Conversation, filter: View["filter"], key: string, target: string, placement: DropPlacement = "inside") {
    const item = this.find(key)
    if (!item || !inSession(item, session) || key === target) return
    this.startManual(session, "manual")
    const peers = ordered(this.forSession(session), "manual", session).filter(row =>
      !!row.pinned === !!item.pinned && (filter === "all" || row.kind === filter))
    const ids = peers.map(keyOf)
    const from = ids.indexOf(key)
    let to = ids.indexOf(target)
    if (from < 0 || to < 0) return
    // A center drop or menu move takes the target's slot. For an edge drop,
    // account for the source row being removed before insertion.
    if (placement === "before" && from < to) to--
    if (placement === "after" && from > to) to++
    if (from === to) return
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

  removeAll(session: Conversation, confirmed = this.forSession(session)) {
    // Keep bookmarks added or saved again while the confirmation was open.
    const selected = selectionOf(confirmed)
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
      () => this.insert(this.newBookmarks(batch.items)),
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
