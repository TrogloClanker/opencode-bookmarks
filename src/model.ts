export const bookmarkColors = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"] as const
export type BookmarkColor = typeof bookmarkColors[number]
export type BookmarkKind = "prompt" | "response"
export interface Bookmark {
  server: string
  sessionID: string
  sessionTitle: string
  kind: BookmarkKind
  messageID: string
  partID: string
  preview: string
  title: string
  color?: BookmarkColor
  pinned?: boolean
  manualPosition?: number
  messageCreatedAt: number
  savedAt: number
  // The host aggregates multiple assistant messages under the first step of a turn.
  anchorID?: string
}

export type Conversation = Pick<Session, "id" | "serverId" | "title"> & { order?: () => string[] }
export type Library = { items: readonly Bookmark[] }
export function textOrdinal(partID: string) {
  const match = /:text:(\d+)$/.exec(partID)
  return match ? Number(match[1]) : -1
}

export function preview(text: string) {
  const line = text.trim().replace(/\s+/gu, " ")
  const chars = Array.from(line.slice(0, 320))
  return chars.length > 150 ? chars.slice(0, 149).join("").trimEnd() + "…" : line
}

function valid(x: Bookmark) {
  return x && ["server", "sessionID", "sessionTitle", "messageID", "partID", "preview", "title"]
    .every(k => typeof x[k as keyof Bookmark] === "string")
    && x.server && x.sessionID && x.messageID
    && (x.kind === "prompt" ? x.partID === x.messageID :
      x.kind === "response" && textOrdinal(x.partID) >= 0 && x.partID === x.messageID + ":text:" + textOrdinal(x.partID))
    && Number.isFinite(x.savedAt) && Number.isFinite(x.messageCreatedAt)
    && (x.color === undefined || bookmarkColors.includes(x.color))
    && (x.pinned === undefined || typeof x.pinned === "boolean")
    && (x.manualPosition === undefined || Number.isFinite(x.manualPosition))
    && (x.anchorID === undefined || typeof x.anchorID === "string")
}

export function decodeLibrary(input: unknown): Library {
  const items = (input as Library | null)?.items
  if (!Array.isArray(items) || !items.every(valid)) throw new Error("Invalid bookmark data")
  return { items }
}

export function readBackup(text: string) {
  const value = JSON.parse(text)
  if (value?.format !== "opencode-response-bookmarks" || value.version !== 1)
    throw new Error("Unrecognized backup format")
  return legacyBookmarks(value)
}

export function legacyBookmarks(value: unknown) {
  return decodeLibrary(value).items.map(x => ({
    ...x, server: x.server === "sidecar" ? "local" : x.server,
  }))
}
