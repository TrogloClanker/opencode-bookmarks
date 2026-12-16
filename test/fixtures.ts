import type { MountedSession, ToastOptions } from "@opencode/plugin/gui"
import { createSignal } from "solid-js"
import { onTestFinished } from "vitest"
import { Bookmarks, type Bookmark } from "../src/bookmarks"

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

export function library(initial: Bookmark[] = []) {
  const events: ToastOptions[] = []
  const [value, set] = createSignal<{ items: readonly Bookmark[] }>({ items: initial })
  const store = {
    get value() { return value() },
    set,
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

export function session(id = sample.sessionID, server = sample.server, projectID = "one") {
  return {
    id,
    visit: {},
    directory: "/a/project",
    server: {
      id: server,
      data: { session: {
        get: () => ({ projectID, title: sample.sessionTitle }),
        message: {
          list: () => [],
          get: (_sid: string, id: string) => id === sample.messageID ? {
            type: "assistant", id, time: { created: sample.messageCreatedAt }, content: [
              { type: "reasoning", text: "ignored" },
              { type: "text", text: sample.preview },
              { type: "tool", id: "tool_3" },
              { type: "text", text: "Second part" },
            ],
          } : id === promptBookmark.messageID ? {
            id, type: "user", time: { created: promptBookmark.messageCreatedAt }, text: promptBookmark.preview,
          } : undefined,
        },
      } },
    },
  } as unknown as MountedSession
}
