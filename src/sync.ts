import type { ServerRef } from "@opencode/plugin/gui"
import type { Bookmark, Bookmarks } from "./bookmarks"
import { bookmarkText, matchesSource } from "./messages"

function confirmedMissing(error: unknown, item: Bookmark) {
  if (!error || typeof error !== "object") return
  const cause = error as { _tag?: unknown; sessionID?: unknown; messageID?: unknown }
  if (cause.sessionID !== item.sessionID) return
  if (cause._tag === "SessionNotFoundError") return "session"
  if (cause._tag === "MessageNotFoundError" && cause.messageID === item.messageID) return "message"
}

async function fetchOriginal(server: ServerRef, item: Bookmark, library: Bookmarks, signal: AbortSignal) {
  if (server.id !== item.server || !server.connected || signal.aborted) return "unknown" as const
  const { sessionID, messageID } = item
  try {
    const message = await server.client.session.message.get({ sessionID, messageID }, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    })
    if (signal.aborted || !matchesSource(message, item)) return "unknown" as const
    return message
  } catch (error) {
    // Network failures, generic 404s and stale renderer state are not deletion signals.
    const reason = confirmedMissing(error, item)
    if (!reason || signal.aborted || !server.connected) return "unknown" as const
    library.forget(item.server, sessionID, reason === "session" ? undefined : messageID)
    return "deleted" as const
  }
}

export async function verify(server: ServerRef, item: Bookmark, library: Bookmarks, signal: AbortSignal) {
  const result = await fetchOriginal(server, item, library, signal)
  return typeof result === "string" ? result : "exists"
}

// Copy directly from the message data. The saved preview has been truncated
// and normalized, and the matching DOM row might not be mounted.
export async function originalText(server: ServerRef, item: Bookmark, library: Bookmarks, signal: AbortSignal) {
  signal.throwIfAborted()
  if (server.id !== item.server) throw new Error("This bookmark belongs to a different server.")
  const cached = server.data.session.message.get(item.sessionID, item.messageID)
  let text = matchesSource(cached, item) ? bookmarkText(cached, item) : undefined
  if (text === undefined) {
    const message = await fetchOriginal(server, item, library, signal)
    signal.throwIfAborted()
    if (message === "deleted") throw new Error("The original message was deleted. Bookmark removed.")
    if (message === "unknown") throw new Error("The original message is unavailable. Try again when connected.")
    text = bookmarkText(message, item)
  }
  if (!text?.trim()) {
    throw new Error(item.kind === "prompt" ? "This prompt has no text to copy." : "The bookmarked response text is unavailable.")
  }
  return text
}

// Re-check missed events on connect. Only contact the server that owns each record.
// A committed revert can drop a suffix of the conversation, so check the specific
// IDs instead of inferring deletion from a missing row or message ordering.
export function synchronize(server: ServerRef, library: Bookmarks, data = server.data) {
  const controller = new AbortController()
  const check = async (sessionID?: string) => {
    // Snapshot IDs before awaiting network reads. Desktop can reconcile a store
    // row in place when another bookmark is saved during this pass.
    const items = library.candidates().filter(item =>
      item.server === server.id && (!sessionID || item.sessionID === sessionID)).map(item => ({ ...item }))
    const seen = new Set<string>()
    for (const item of items) {
      if (controller.signal.aborted || !server.connected) return
      const id = JSON.stringify([item.sessionID, item.messageID])
      if (seen.has(id)) continue
      seen.add(id)
      await verify(server, item, library, controller.signal)
    }
  }
  const offDelete = data.on("session.deleted", event => {
    library.forget(server.id, event.data.sessionID)
  })
  const offRename = data.on("session.renamed", event => {
    library.sessionRenamed(server.id, event.data.sessionID, event.data.title)
  })
  const offRevert = data.on("session.revert.committed", event => {
    void check(event.data.sessionID)
  })
  void check()
  return () => {
    offDelete()
    offRename()
    offRevert()
    controller.abort()
  }
}
