import type { MountedSession } from "@opencode/plugin/gui"
import type { BookmarkKind } from "./bookmarks"

type Messages = MountedSession["server"]["data"]["session"]["message"]
type Entry = { readonly id: string; readonly type: string }

// The first row of a partially loaded turn can be an assistant message. Its
// row ID changes when Desktop prepends the page containing the user's prompt.
// Only user messages are valid #message- destinations.
export function locateTurn(history: readonly Entry[], messageID: string, kind: BookmarkKind) {
  let index = history.length - 1
  while (index >= 0 && history[index].id !== messageID) index--
  if (index < 0) return
  // A prompt is its own destination, even at the start of a page or
  // when the next message is another user prompt.
  if (kind === "prompt") {
    if (history[index].type !== "user") throw new Error("The prompt is unavailable.")
    return { promptID: messageID, nextID: undefined, needsEarlierPage: false, fromEnd: false }
  }
  if (history[index].type !== "assistant") throw new Error("The reply is unavailable.")

  let start = index - 1
  while (start >= 0 && history[start].type !== "user" && history[start].type !== "shell") start--
  let end = index + 1
  while (end < history.length && history[end].type !== "user") end++

  const promptID = history[start]?.type === "user" ? history[start].id : undefined
  const nextID = history[end]?.id
  return {
    promptID,
    nextID,
    needsEarlierPage: start < 0,
    // Final answers after hundreds of tools are often just above the next prompt.
    fromEnd: !!nextID && (!promptID || end - index < index - start),
  }
}

export type Turn = NonNullable<ReturnType<typeof locateTurn>>

export async function loadTurn(
  messages: Messages, sessionID: string, messageID: string, signal: AbortSignal, active: () => void,
  kind: BookmarkKind,
): Promise<Turn> {
  active()
  if (!messages.get(sessionID, messageID)) await messages.sync(sessionID)

  // Loading a deep session can take longer than a fixed jump timeout. Limit
  // stalled pages instead, and never request an entire session at once.
  let oldest: string | undefined
  let stalledAt = Date.now()
  for (;;) {
    active()
    const history = messages.list(sessionID)
    if (history[0]?.id !== oldest) {
      oldest = history[0]?.id
      stalledAt = Date.now()
    }
    const turn = messages.get(sessionID, messageID) && locateTurn(history, messageID, kind)
    if (turn && !turn.needsEarlierPage) return turn
    const remaining = stalledAt + 20000 - Date.now()
    if (remaining <= 0) throw new Error("OpenCode stopped loading older messages. Try again.")
    if (messages.loading(sessionID)) {
      await new Promise(resolve => setTimeout(resolve, 60))
      continue
    }
    if (!messages.more(sessionID)) {
      if (turn) return turn
      throw new Error("The original exchange is unavailable.")
    }
    const page = AbortSignal.any([signal, AbortSignal.timeout(remaining)])
    await messages.loadMore(sessionID, { signal: page })
    page.throwIfAborted()
    if (messages.list(sessionID)[0]?.id === oldest) {
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
}
