import type { MountedSession } from "@opencode/plugin/gui"
import type { Bookmark, BookmarkKind } from "./bookmarks"

type Message = ReturnType<MountedSession["server"]["data"]["session"]["message"]["list"]>[number]
const messageTypes = { prompt: "user", response: "assistant" } as const
type Source = Extract<Message, { type: typeof messageTypes[BookmarkKind] }>

export function matchesSource(message: Message | undefined, target: Pick<Bookmark, "messageID" | "kind">): message is Source {
  return message?.id === target.messageID && message.type === messageTypes[target.kind]
}

export function textOrdinal(partID: string) {
  const match = /:text:(\d+)$/.exec(partID)
  return match ? Number(match[1]) : -1
}

export function preview(text: string) {
  const line = text.trim().replace(/\s+/gu, " ")
  const chars = Array.from(line.slice(0, 320))
  return chars.length > 150 ? chars.slice(0, 149).join("").trimEnd() + "…" : line
}

// Copy preserves the original whitespace and never substitutes attachment names or a preview.
export function bookmarkText(message: Source, item: Bookmark) {
  if (message.type === "user") return message.text
  const ordinal = textOrdinal(item.partID)
  return message.content.filter(part => part.type === "text")[ordinal]?.text
}

export function bookmarkFromMessage(session: MountedSession, message: Source, ordinal?: number): Bookmark | undefined {
  const info = session.server.data.session.get(session.id)
  if (!info || !Number.isFinite(message.time?.created)) return
  let partID = message.id
  let text: string
  if (message.type === "user") {
    text = message.text.trim() || message.files?.map(file => file.name || "Attachment").join(", ") || "Prompt"
  } else {
    const parts = message.content.filter(part => part.type === "text")
    let index = ordinal ?? parts.length - 1
    while (ordinal === undefined && index >= 0 && !parts[index].text.trim()) index--
    text = parts[index]?.text
    if (!text?.trim()) return
    partID = `${message.id}:text:${index}`
  }
  return {
    server: session.server.id,
    sessionID: session.id,
    sessionTitle: info.title || "Untitled session",
    kind: message.type === "user" ? "prompt" : "response",
    messageID: message.id,
    partID,
    title: "",
    preview: preview(text),
    messageCreatedAt: message.time.created,
    savedAt: Date.now(),
  }
}

// The timeline is virtualized. Its last mounted row may be far from the latest message.
export function latestBookmark(session: MountedSession, kind: BookmarkKind): Bookmark | undefined {
  const data = session.server.data.session
  const boundary = data.get(session.id)?.revert?.messageID
  const pending = new Set(data.pending.list(session.id).map(entry => entry.id))
  const messages = data.message.list(session.id)
  const type = messageTypes[kind]
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.type !== type || pending.has(message.id)) continue
    // Desktop hides this suffix as soon as a revert is staged.
    if (boundary && message.id >= boundary) continue
    const item = bookmarkFromMessage(session, message)
    if (item) return item
  }
}
