import { afterEach, describe, expect, it, vi } from "vitest"
import { loadTurn, locateTurn } from "../src/history"

const prompt = { id: "msg_prompt", type: "user" }
const placeholder = { id: "msg_step", type: "assistant" }
const answer = { id: "msg_answer", type: "assistant" }
const next = { id: "msg_next", type: "user" }

function pages(...pages: { id: string; type: string }[][]) {
  let history = pages.shift()!
  const loadMore = vi.fn(async () => { history = [...pages.shift()!, ...history] })
  const cache = {
    sync: vi.fn(async () => {}),
    list: () => history,
    get: (_sid: string, id: string) => history.find(m => m.id === id),
    more: () => pages.length > 0,
    loading: () => false,
    loadMore,
  }
  const controller = new AbortController()
  const load = (target = answer) => loadTurn(cache as unknown as Parameters<typeof loadTurn>[0],
    "ses_example", target.id, controller.signal, () => controller.signal.throwIfAborted(),
    target.type === "user" ? "prompt" : "response")
  return { load, cache, controller }
}

afterEach(() => vi.useRealTimers())

describe("Recovering a bookmarked turn", () => {
  it("stops at the selected prompt, even on a page boundary before a compaction", async () => {
    const { load, cache } = pages([next], [{ type: "compaction", id: "msg_summary" }, answer],
      [prompt], [{ ...prompt, id: "msg_older" }])
    expect(await load(prompt)).toEqual({ promptID: prompt.id, nextID: undefined, needsEarlierPage: false, fromEnd: false })
    expect(cache.loadMore).toHaveBeenCalledTimes(2)
  })

  it("never substitutes a neighboring user prompt or an answer with the wrong role", () => {
    expect(locateTurn([prompt, next], prompt.id, "prompt")?.promptID).toBe(prompt.id)
    expect(() => locateTurn([answer], answer.id, "prompt")).toThrow("prompt is unavailable")
    expect(() => locateTurn([prompt], prompt.id, "response")).toThrow("reply is unavailable")
  })

  it("keeps paging after finding the reply and the provisional assistant row", async () => {
    const { load, cache } = pages([next], [placeholder, answer], [prompt], [{ ...prompt, id: "msg_older" }])
    expect(await load()).toMatchObject({ promptID: prompt.id, nextID: next.id, fromEnd: true })
    expect(cache.loadMore).toHaveBeenCalledTimes(2)
    expect(cache.sync).toHaveBeenCalledOnce()
  })

  it("crosses compactions and synthetic messages even when the response is already cached", async () => {
    const { load, cache } = pages([placeholder, answer], [
      { type: "compaction", id: "msg_summary" }, { type: "synthetic", id: "msg_reminder" },
    ], [prompt, { type: "compaction", id: "msg_earlier" }])
    expect(await load()).toMatchObject({ promptID: prompt.id, nextID: undefined, fromEnd: false })
    expect(cache.sync).not.toHaveBeenCalled()
    expect(cache.loadMore).toHaveBeenCalledTimes(2)
  })

  it("uses conversation order and keeps a nearby user prompt as the starting point", () => {
    const unrelated = { type: "user", id: "msg_z" }
    expect(locateTurn([unrelated, prompt, answer, placeholder, next], answer.id, "response"))
      .toMatchObject({ promptID: prompt.id, fromEnd: false })
    expect(locateTurn([unrelated, { type: "shell", id: "msg_shell" }, answer, next], answer.id, "response"))
      .toMatchObject({ promptID: undefined, nextID: next.id, fromEnd: true })
  })

  it("allows a deep load to take over 35 seconds while pages keep arriving", async () => {
    vi.useFakeTimers()
    const { load, cache } = pages([next], [answer], [placeholder], [prompt])
    const page = cache.loadMore.getMockImplementation()!
    cache.loadMore.mockImplementation(async () => {
      vi.advanceTimersByTime(13000)
      await page()
    })
    expect(await load()).toMatchObject({ promptID: prompt.id })
    expect(cache.loadMore).toHaveBeenCalledTimes(3)
  })

  it("stops a stalled request instead of polling forever", async () => {
    vi.useFakeTimers()
    const { load, cache } = pages([answer], [prompt])
    cache.loading = () => true
    const result = expect(load()).rejects.toThrow("stopped loading older messages")
    await vi.advanceTimersByTimeAsync(21000)
    await result
    expect(cache.loadMore).not.toHaveBeenCalled()
  })

  it("stops on cancellation without requesting another page", async () => {
    const { load, cache, controller } = pages([next], [answer], [prompt])
    cache.loadMore.mockImplementation(async () => controller.abort())
    await expect(load()).rejects.toMatchObject({ name: "AbortError" })
    expect(cache.loadMore).toHaveBeenCalledOnce()
  })
})
