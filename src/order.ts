import type { MountedSession, Persisted } from "@opencode/plugin/gui"
import { Schema } from "effect"
import type { Bookmark } from "./bookmarks"
import { textOrdinal } from "./messages"

export const sortOptions = [
  { sort: "newest", label: "Newest saved" },
  { sort: "oldest", label: "Oldest saved" },
  { sort: "conversation", label: "Conversation order" },
  { sort: "manual", label: "Manual" },
] as const

export const filters = [
  { kind: "all", label: "All" },
  { kind: "prompt", label: "Prompts" },
  { kind: "response", label: "Responses" },
] as const

export const ViewSchema = Schema.Struct({
  filter: Schema.Literals(filters.map(option => option.kind)),
  sort: Schema.Literals(sortOptions.map(option => option.sort)),
  compact: Schema.Boolean,
})
export type View = typeof ViewSchema.Type
export type SessionView = (session: MountedSession) => Pick<Persisted<View>, "value" | "update">
export const defaultView: View = { filter: "all", sort: "newest", compact: false }

export function conversationOrder(items: readonly Bookmark[], session: MountedSession) {
  let loaded: Map<string, number> | undefined
  return [...items].sort((a, b) => {
    if (a.messageID === b.messageID) return textOrdinal(a.partID) - textOrdinal(b.partID)
    const byTime = a.messageCreatedAt - b.messageCreatedAt
    if (byTime) return byTime
    // Only consult the loaded timeline when different messages share a timestamp.
    loaded ??= new Map(session.server.data.session.message.list(session.id).map((message, index) => [message.id, index]))
    const ai = loaded.get(a.messageID) ?? Infinity
    const bi = loaded.get(b.messageID) ?? Infinity
    return ai - bi || (a.messageID < b.messageID ? -1 : 1)
  })
}

export function ordered(items: readonly Bookmark[], sort: View["sort"], session: MountedSession) {
  switch (sort) {
    case "newest": return [...items].sort((a, b) => b.savedAt - a.savedAt)
    case "oldest": return [...items].sort((a, b) => a.savedAt - b.savedAt)
    case "conversation": return conversationOrder(items, session)
    case "manual":
      // A new collection created while Manual is already selected starts in insertion order.
      return [...items].sort((a, b) =>
        (a.manualPosition ?? Infinity) - (b.manualPosition ?? Infinity) || a.savedAt - b.savedAt)
  }
}

export function panelOrder(items: readonly Bookmark[], sort: View["sort"], session: MountedSession) {
  const rows = ordered(items, sort, session)
  return [...rows.filter(row => row.pinned), ...rows.filter(row => !row.pinned)]
}
