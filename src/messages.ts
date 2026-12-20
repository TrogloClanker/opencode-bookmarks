import { preview, textOrdinal, type Bookmark, type BookmarkKind, type Conversation } from "./model"

export interface Source {
  id: string
  type: string
  text?: string
  time?: { created?: number }
  files?: { name?: string }[]
  content?: { type: string; text?: string }[]
}

function parts(source: Source) {
  return (source.content ?? []).filter(p => p.type === "text")
}

// Attachments provide labels, never a substitute for the original prompt text.
export function attachmentNames(source: Source) {
  if (source.type !== "user" || !Array.isArray(source.files)) return []
  return source.files.map((file, index) => {
    const name = typeof file?.name === "string" ? file.name.trim() : ""
    return name.split(/[/\\]/).pop() || "Attachment " + (index + 1)
  })
}

export function original(source: Source, item: Bookmark) {
  if (source.id !== item.messageID) return
  if (item.kind === "prompt") return source.type === "user" ? source.text : undefined
  if (source.type === "assistant") return parts(source)[textOrdinal(item.partID)]?.text
}

export function bookmark(source: Source, session: Conversation, anchorID?: string): Bookmark | undefined {
  let partID = source.id
  let text = ""
  if (source.type === "user") {
    text = source.text?.trim() || attachmentNames(source).join(", ") || "Prompt"
  } else if (source.type === "assistant") {
    const texts = parts(source)
    let i = texts.length - 1
    while (i >= 0 && !texts[i].text?.trim()) i--
    if (i < 0) return
    text = texts[i].text!
    partID += ":text:" + i
  } else return
  const created = source.time?.created
  if (!source.id || typeof created !== "number" || !Number.isFinite(created)) return
  return {
    server: session.serverId, sessionID: session.id, sessionTitle: session.title || "Untitled session",
    messageID: source.id, partID, kind: source.type === "user" ? "prompt" : "response",
    preview: preview(text), title: "", messageCreatedAt: created, savedAt: Date.now(),
    ...(anchorID && anchorID !== source.id ? { anchorID } : {}),
  }
}

export function latest(turns: TurnSummary[], kind: BookmarkKind) {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]
    if (kind === "prompt" && turn.role === "user") return turn
    if (kind === "response" && turn.role === "assistant" && turn.completed && turn.text.trim()) return turn
  }
}

// Migrated saves can lack a turn anchor. A preview is only a display hint.
// In particular, a staged revert can hide the actual owner of identical text.
export function previewHint(items: readonly Bookmark[], turn: TurnSummary, next?: TurnSummary) {
  if (turn.role !== "assistant" || turn.steps < 2 || !turn.timestamp) return false
  const until = next?.timestamp ?? Infinity
  let text: string | undefined
  return items.some(b => {
    if (b.kind !== "response" || b.anchorID || b.messageCreatedAt < turn.timestamp || b.messageCreatedAt >= until)
      return false
    const fragment = b.preview.replace(/…$/, "")
    if (!fragment) return false
    text ??= turn.text.trim().replace(/\s+/gu, " ")
    return text.startsWith(fragment) || text.includes(" " + fragment)
  })
}

type Read = { status: "ok"; source: Source } | { status: "session" | "message" } |
  { status: "unknown"; unavailable: boolean }
export async function readMessage(server: ServerService, owner: string, sid: string, id: string): Promise<Read> {
  const path = "/api/session/" + server.EncodeUri(sid) + "/message/" + server.EncodeUri(id)
  try {
    const res = await server.RequestAsync("GET", path, null, { server: owner, timeout: 10 })
    const body = res.json
    if (res.ok && body?.data?.id === id) return { status: "ok", source: body.data }
    if (res.status === 404 && body?.sessionID === sid) {
      if (body._tag === "SessionNotFoundError") return { status: "session" }
      if (body._tag === "MessageNotFoundError" && body.messageID === id) return { status: "message" }
    }
    // An ambiguous message error (e.g. an untyped 404) needn't stop the
    // entire session scan. Back off when the server itself is unavailable.
    return { status: "unknown", unavailable: [0, 401, 429, 502, 503, 504].includes(res.status) }
  } catch { return { status: "unknown", unavailable: true } }
}

// Scan backward through bounded pages only for multi-step replies. Reset at each newer
// user prompt. Never save a later turn just because the requested anchor is off screen.
export async function resolveTurn(server: ServerService, session: Conversation, turn: TurnSummary,
  active: () => boolean) {
  if (turn.role === "user" || turn.steps <= 1) {
    const answer = await readMessage(server, session.serverId, session.id, turn.messageId)
    if (answer.status !== "ok" || answer.source.type !== turn.role || !active()) return
    return bookmark(answer.source, session)
  }
  const base = "/api/session/" + server.EncodeUri(session.id) + "/message?limit=80"
  let cursor = ""
  let candidate: Bookmark | undefined
  const seen = new Set<string>()
  while (active() && !seen.has(cursor)) {
    seen.add(cursor)
    const page = await server.RequestAsync("GET", base + (cursor ? "&cursor=" + server.EncodeUri(cursor) :
      "&order=desc"), null, { server: session.serverId, timeout: 10 })
    if (!active() || !page.ok || !Array.isArray(page.json?.data)) return
    for (const msg of page.json.data as Source[]) {
      if (msg.type === "user" || msg.type === "note") candidate = undefined
      if (msg.type !== "assistant") continue
      candidate ??= bookmark(msg, session, turn.messageId)
      if (msg.id === turn.messageId) return candidate
    }
    cursor = page.json.cursor?.next
    if (!cursor || !page.json.data.length) return
  }
}
