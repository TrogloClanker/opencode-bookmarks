import type { ServerRef } from "@opencode/plugin/gui"
import { describe, expect, it, vi } from "vitest"
import { sample, library, promptBookmark } from "./fixtures"
import { synchronize, verify } from "../src/sync"

function createServer() {
  const handlers = new Map<string, () => void>()
  const get = vi.fn().mockResolvedValue({ id: sample.messageID, type: "assistant" })
  const server = {
    id: sample.server,
    connected: true,
    client: { session: { message: { get } } },
    data: {
      on(event: string, handler: (e: { data: { sessionID: string } }) => void) {
        handlers.set(event, () => handler({ data: { sessionID: sample.sessionID } }))
        return () => handlers.delete(event)
      },
    },
  }
  return { server: server as unknown as ServerRef, get, handlers }
}

const missing = { _tag: "MessageNotFoundError", sessionID: sample.sessionID, messageID: sample.messageID }
const other = { ...sample, messageID: "msg_003", partID: "msg_003:text:0" }

describe("Confirming a deletion", () => {
  it("verifies the user message and removes only that bookmark if the prompt is deleted", async () => {
    const { bookmarks } = library([sample, promptBookmark])
    const { get, server } = createServer()
    const signal = new AbortController().signal
    get.mockResolvedValueOnce({ id: promptBookmark.messageID, type: "user" })
    expect(await verify(server, promptBookmark, bookmarks, signal)).toBe("exists")
    get.mockRejectedValueOnce({ ...missing, messageID: promptBookmark.messageID })
    expect(await verify(server, promptBookmark, bookmarks, signal)).toBe("deleted")
    expect(bookmarks.items).toEqual([sample])
  })

  it.each([
    new Error("offline"), { status: 404 }, { _tag: "ServiceUnavailableError" },
    { ...missing, messageID: other.messageID }, { ...missing, sessionID: "another" },
  ])("keeps the original when there is no matching deletion (%j)", async cause => {
    const { bookmarks } = library([sample])
    const { get, server } = createServer()
    get.mockRejectedValue(cause)
    expect(await verify(server, sample, bookmarks, new AbortController().signal)).toBe("unknown")
    expect(bookmarks.items).toEqual([sample])
  })

  it("does not query a different server or an offline connection", async () => {
    const { bookmarks } = library([sample])
    const { get, server } = createServer()
    for (const source of [{ ...server, connected: false }, { ...server, id: "another" }]) {
      await verify(source, sample, bookmarks, new AbortController().signal)
    }
    expect(get).not.toHaveBeenCalled()
    expect(bookmarks.items).toEqual([sample])
  })

  it("reconciles an offline deletion on startup without clearing other sessions or servers", async () => {
    const foreign = { ...sample, server: "another" }
    const sibling = { ...other, sessionID: "ses_other" }
    const { bookmarks } = library([sample, sibling, foreign])
    const { get, server } = createServer()
    get.mockRejectedValueOnce({ _tag: "SessionNotFoundError", sessionID: sample.sessionID })
    const dispose = synchronize(server, bookmarks)
    await vi.waitFor(() => expect(bookmarks.items).toEqual([sibling, foreign]))
    expect(get).toHaveBeenCalledTimes(2)
    dispose()
  })

  it("deletes only the missing message after a committed revert and releases listeners", async () => {
    const { bookmarks } = library([sample, other])
    const { get, server, handlers } = createServer()
    const dispose = synchronize(server, bookmarks)
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    get.mockRejectedValueOnce(missing)
    handlers.get("session.revert.committed")!()
    await vi.waitFor(() => expect(bookmarks.items).toEqual([other]))
    handlers.get("session.deleted")!()
    expect(bookmarks.items).toEqual([])
    dispose()
    expect(handlers.size).toBe(0)
  })

  it("ignores an obsolete check after cleanup", async () => {
    const { bookmarks } = library([sample])
    const { get, server } = createServer()
    get.mockRejectedValue(missing)
    const dispose = synchronize(server, bookmarks)
    dispose()
    await Promise.resolve()
    expect(bookmarks.items).toEqual([sample])
  })
})
