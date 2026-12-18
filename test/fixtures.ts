import { onTestFinished } from "vitest"
import { Bookmarks } from "../src/bookmarks"
import type { Bookmark, Library } from "../src/model"

export const sample: Bookmark = {
  server: "sidecar",
  sessionID: "ses_a",
  sessionTitle: "Theme on startup",
  kind: "response",
  messageID: "msg_001",
  partID: "msg_001:text:0",
  preview: "Restore the theme before the first paint.",
  title: "",
  messageCreatedAt: 2,
  savedAt: 123,
}

export const promptBookmark: Bookmark = {
  ...sample,
  kind: "prompt",
  messageID: "msg_000",
  partID: "msg_000",
  preview: "Why does the theme flicker?",
  messageCreatedAt: 1,
  savedAt: 124,
}

export function library(initial: Bookmark[] = [], onWrite?: () => void) {
  const events: Parameters<ConstructorParameters<typeof Bookmarks>[1]["show"]>[0][] = []
  const store = {
    value: { items: initial as readonly Bookmark[] },
    set(value: Library) { this.value = value; onWrite?.() },
  }
  const bookmarks = new Bookmarks(store, {
    show(options) {
      events.push(options)
      return { dismiss() {} }
    },
  })
  onTestFinished(() => bookmarks.dispose())
  return { bookmarks, events, store }
}

export function session(id = sample.sessionID, serverId = sample.server, projectID = "one") {
  return { id, serverId, projectID, title: sample.sessionTitle, order: (): string[] => [] }
}
