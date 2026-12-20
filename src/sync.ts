import type { Bookmarks } from "./bookmarks"
import { readMessage } from "./messages"

// Never infer deletion from a missing timeline row. Only use the originating
// server and a typed, ID-matched response, including after committed reverts.
export function synchronize(ctx: WindowContext, library: Bookmarks) {
  const { Server, Sessions } = ctx.services
  const pending = new Map<string, { repeat: boolean }>()
  const sessionKey = (owner: string, sid: string) => JSON.stringify([owner, sid])
  ctx.Disposing.Connect(() => pending.clear())

  async function check(owner: string, sid: string) {
    const key = sessionKey(owner, sid)
    const running = pending.get(key)
    if (running) {
      // The in-flight read may predate a committed revert. Coalesce fresh events.
      running.repeat = true
      return
    }
    const pass = { repeat: false }
    pending.set(key, pass)
    try {
      do {
        pass.repeat = false
        const messages = new Set<string>()
        for (const item of library.candidates()) {
          if (item.server === owner && item.sessionID === sid) messages.add(item.messageID)
        }
        for (const id of messages) {
          const result = await readMessage(Server, owner, sid, id)
          if (pending.get(key) !== pass) return
          if (result.status === "session") return library.forget(owner, sid)
          if (result.status === "message") library.forget(owner, sid, id)
          if (pass.repeat || (result.status === "unknown" && result.unavailable)) break
        }
      } while (pass.repeat)
    } finally {
      if (pending.get(key) === pass) pending.delete(key)
    }
  }
  function connected() {
    const s = Sessions.Routed()
    if (s && Server.IsLive()) void check(s.serverId, s.id)
  }
  Server.OnEvent("session.", { server: "*" }).Connect(e => {
    const sid = e.data?.sessionID
    if (!sid || !e.serverId) return
    if (e.type === "session.deleted") {
      pending.delete(sessionKey(e.serverId, sid))
      library.forget(e.serverId, sid)
    }
    if (e.type === "session.renamed" && typeof e.data.title === "string")
      library.sessionRenamed(e.serverId, sid, e.data.title)
    if (e.type === "session.revert.committed") void check(e.serverId, sid)
  })
  Sessions.RoutedChanged.Connect(connected)
  Server.Connected.Connect(live => { if (live) connected() })
  connected()
}
