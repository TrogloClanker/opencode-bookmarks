import { expect, it, vi } from "vitest"
import { keyOf } from "../src/bookmarks"
import { registerImport } from "../src/import"
import { promptBookmark, sample } from "./fixtures"
import { host, legacyStore } from "./host"

const saved = { ...sample, server: "local", title: "Keep me", color: "red" as const }
const added = { ...promptBookmark, color: "cyan", pinned: true, manualPosition: 2 }
const other = { ...sample, sessionID: "different", server: "remote" }
const ok = (stdout: string): ProcessOutput => ({ ok: true, code: 0, stdout, stderr: "", timedOut: false })
const output = (...items: unknown[]) => ok(JSON.stringify({ items }))
const failed = { ...ok(""), ok: false, code: undefined, error: "private details" }
const backup = (items: unknown[]) => JSON.stringify({ version: 1, format: "opencode-response-bookmarks", items })

it("retries a cold local lookup without starting the reader twice", async () => {
  vi.useFakeTimers()
  try {
    const h = setup()
    h.read.mockResolvedValueOnce({ ok: false, status: 404 }).mockResolvedValueOnce({ ok: false, status: 503 })
    const pending = h.run()
    await vi.runAllTimersAsync()
    await pending
    expect(h.read).toHaveBeenCalledTimes(3)
    expect(h.start).toHaveBeenCalledTimes(2) // uname and the reader
    expect(h.Dialog.ConfirmAsync).toHaveBeenCalledOnce()
    expect(h.toast.Dismiss).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
})

it("stops a missing-package lookup and offers the JSON fallback", async () => {
  vi.useFakeTimers()
  try {
    const h = setup()
    h.read.mockResolvedValue({ ok: false, status: 404 })
    const pending = h.run()
    await vi.runAllTimersAsync()
    await pending
    expect(h.read).toHaveBeenCalledTimes(5)
    expect(h.start).not.toHaveBeenCalled()
    expect(h.Toast.Show.mock.calls.at(-1)?.[0]).toMatchObject({
      variant: "error", actions: [{ label: "Use JSON backup" }],
    })
    expect(h.Dialog.PromptAsync).not.toHaveBeenCalled()
    expect(h.bookmarks.items).toEqual([saved])
  } finally { vi.useRealTimers() }
})

function setup(platform = "macos", arch = "arm64", directory = "/apps/user folder/gui", h = host([saved])) {
  const { App, Process, Dialog, Toast } = h.services
  App.Platform = platform
  legacyStore(h, [sample, added, added, other], { directory, arch })
  const importer = registerImport(h.ctx, h.bookmarks)
  return { ...h, ...importer, start: Process.RunAsync, Dialog, Toast }
}

it("reviews exactly the additions, normalizing the local server and duplicates before counting", async () => {
  const h = setup()
  h.Dialog.ConfirmAsync.mockImplementation(async (dialog: DialogConfirmSpec) => {
    expect(h.bookmarks.items).toEqual([saved])
    expect(dialog.title).toBe("Import 2 new bookmarks?")
    expect(dialog.body).toContain("4 bookmarks across 2 sessions. 2 duplicates")
    return true
  })
  await h.run()
  expect(h.read).toHaveBeenCalledWith("GET", "/api/plugin/gui?id=opencode-response-bookmarks",
    null, { server: "local", directory: "/app/data/bookmarks", timeout: 10 })
  expect(h.bookmarks.items).toHaveLength(3)
  expect(h.bookmarks.items).toContainEqual(saved)
  expect(h.bookmarks.items).toContainEqual({ ...added, server: "local" })
  expect(h.bookmarks.items).toContainEqual(other)
  expect(h.Toast.Success).toHaveBeenCalledWith("Imported 2 bookmarks", "2 duplicates skipped")
  expect(h.Dialog.PromptAsync).not.toHaveBeenCalled()
  const previous = h.bookmarks.items
  h.start.mockResolvedValueOnce(ok("arm64")).mockResolvedValueOnce(output(sample, added, other))
  await h.run()
  expect(h.bookmarks.items).toBe(previous)
  expect(h.Dialog.ConfirmAsync).toHaveBeenCalledOnce()
  expect(h.Toast.Info).toHaveBeenCalledWith(expect.stringContaining("already saved"), expect.any(String))
  expect(h.Toast.Show).not.toHaveBeenCalled()
})

it("remembers a full import after deletion and restart, but still allows an explicit restore", async () => {
  const h = setup()
  h.Dialog.ConfirmAsync.mockResolvedValue(true)
  await h.run()
  const key = keyOf({ ...added, server: "local" })
  h.bookmarks.remove(key)
  expect(h.visible()).toBe(false)
  h.disposing.Fire()

  const profile = host([...h.bookmarks.items], new Map(h.values))
  const restarted = setup("macos", "arm64", "/apps/gui", profile)
  await restarted.check()
  expect(restarted.visible()).toBe(false)
  expect(restarted.read).not.toHaveBeenCalled()
  expect(restarted.bookmarks.find(key)).toBeUndefined()
  restarted.Dialog.ConfirmAsync.mockResolvedValue(true)
  await restarted.commands.import.run()
  expect(restarted.read).toHaveBeenCalledOnce()
  expect(restarted.bookmarks.find(key)).toEqual({ ...added, server: "local" })
  expect(restarted.bookmarks.items).toContainEqual(saved)
})

it("hides an already open menu when a different window finishes importing", async () => {
  const h = setup()
  const otherWindow = setup("macos", "arm64", "/apps/gui", host([saved], h.values))
  await otherWindow.check()
  expect(otherWindow.visible()).toBe(true)
  h.Dialog.ConfirmAsync.mockResolvedValue(true)
  await h.run()
  expect(otherWindow.visible()).toBe(false)
})

it("only records completion when recovery covers all previously detected v1 bookmarks", async () => {
  const h = setup("windows", "arm64", "C:/apps/gui")
  await h.check()
  h.start.mockResolvedValue({ ...failed, code: 3 })
  h.Dialog.PromptAsync.mockResolvedValueOnce(backup([added])).mockResolvedValueOnce(backup([other]))
  h.Dialog.ConfirmAsync.mockResolvedValue(true)
  await h.commands.import.run()
  await h.toastAction("Use JSON backup")
  expect(h.visible()).toBe(true)
  await h.commands.import.run()
  await h.toastAction("Use JSON backup")
  h.bookmarks.remove(keyOf(other))
  expect(h.visible()).toBe(false)
  expect(h.read).toHaveBeenCalledTimes(3)
})

it("reviews a backup on request after a failed read without overwriting edits or retrying the helper", async () => {
  const h = setup("windows", "arm64", "C:/apps/gui")
  h.start.mockResolvedValue({ ...failed, code: 3 })
  h.Dialog.PromptAsync.mockResolvedValue(backup([sample, added, added]))
  h.Dialog.ConfirmAsync.mockResolvedValue(true)
  await h.commands.import.run()
  expect(h.Dialog.PromptAsync).not.toHaveBeenCalled()
  await h.toastAction("Use JSON backup")
  expect(h.Dialog.ConfirmAsync).toHaveBeenCalledWith(expect.objectContaining({
    title: "Import 1 new bookmark?", body: expect.stringContaining("2 duplicates will be skipped"),
  }))
  expect(h.bookmarks.items).toEqual([{ ...added, server: "local" }, saved])
  expect(h.start).toHaveBeenCalledOnce()
  expect(h.values.size).toBe(0)
})

it.each([null, " ", "not JSON", "{}", backup([]), backup([added, { ...other, color: "invalid" }])])(
  "never merges a cancelled, empty or invalid recovery", async text => {
    const h = setup("windows", "arm64", "C:/apps/gui")
    h.start.mockResolvedValue(output())
    h.Dialog.PromptAsync.mockResolvedValue(text)
    await h.run()
    await h.toastAction("Use JSON backup")
    expect(h.Dialog.PromptAsync).toHaveBeenCalledOnce()
    expect(h.Dialog.ConfirmAsync).not.toHaveBeenCalled()
    expect(h.bookmarks.items).toEqual([saved])
    expect(h.values.size).toBe(0)
  })

it("ignores recovery actions after unloading", async () => {
  const h = setup("windows", "arm64", "C:/apps/gui")
  h.start.mockResolvedValue(output())
  await h.run()
  h.disposing.Fire()
  await h.toastAction("Use JSON backup")
  expect(h.Dialog.PromptAsync).not.toHaveBeenCalled()
})

it.each([
  ["macos", "arm64", "macos-arm64"], ["macos", "x86_64", "macos-x64"],
  ["linux", "aarch64", "linux-arm64"], ["linux", "x86_64", "linux-x64"],
  ["windows", "arm64", "windows-arm64.exe"], ["windows", "x86_64", "windows-x64.exe"],
])("launches the bundled %s %s reader and leaves the library intact on cancel", async (platform, arch, file) => {
  const root = platform === "windows" ? "C:\\A B\\gui" : "/apps/user folder/gui"
  const h = setup(platform, arch, root)
  if (platform === "windows" && arch === "x86_64") h.start.mockResolvedValueOnce(failed)
  h.Dialog.ConfirmAsync.mockResolvedValue(false)
  await h.run()
  expect(h.start).toHaveBeenLastCalledWith({
    program: root.replace(/\\/g, "/") + "/bin/read-v1-" + file, args: ["--read-v1"], timeout: 10,
  })
  expect(h.Dialog.ConfirmAsync).toHaveBeenCalledOnce()
  expect(h.bookmarks.items).toEqual([saved])
})

it("ignores a pending second click and a confirmation returned after unloading", async () => {
  const h = setup()
  h.Dialog.ConfirmAsync.mockImplementation(async () => { h.disposing.Fire(); return true })
  await Promise.all([h.run(), h.run()])
  expect(h.read).toHaveBeenCalledOnce()
  expect(h.Dialog.ConfirmAsync).toHaveBeenCalledOnce()
  expect(h.bookmarks.items).toEqual([saved])
})

it("shares the silent lookup with a simultaneous command and hides the action until ready", async () => {
  const h = setup()
  h.Dialog.ConfirmAsync.mockResolvedValue(false)
  const checking = h.check()
  expect(h.visible()).toBe(false)
  await Promise.all([checking, h.check(), h.run()])
  expect(h.read).toHaveBeenCalledOnce()
  expect(h.start).toHaveBeenCalledTimes(2)
  expect(h.Dialog.ConfirmAsync).toHaveBeenCalledOnce()
  expect(h.visible()).toBe(true)
})

it("keeps a failed check quiet and retries it on the next visit", async () => {
  const h = setup()
  h.start.mockResolvedValueOnce(ok("invalid"))
  await h.check()
  expect(h.visible()).toBe(false)
  expect(h.Toast.Show).not.toHaveBeenCalled()
  expect(h.Toast.Error).not.toHaveBeenCalled()
  h.start.mockResolvedValueOnce(ok("arm64"))
  await h.check()
  expect(h.visible()).toBe(true)
  expect(h.Dialog.ConfirmAsync).not.toHaveBeenCalled()
})

it("does not restore duplicates removed during review or overwrite a concurrent save", async () => {
  const h = setup()
  const fresh = { ...other, title: "just saved" }
  h.Dialog.ConfirmAsync.mockImplementation(async () => {
    h.bookmarks.forget(saved.server, saved.sessionID)
    h.bookmarks.add(fresh)
    return true
  })
  await h.run()
  expect(h.bookmarks.items).toEqual([{ ...added, server: "local" }, fresh])
  expect(h.visible()).toBe(true)
})

it.each(["relative/gui", "/apps/../gui", "//share/gui", "/apps/wrong", ""])(
  "never starts a helper from a bad plugin path %s", async directory => {
    const h = setup("macos", "arm64", directory)
    await h.run()
    expect(h.start).not.toHaveBeenCalled()
    expect(h.Toast.Show.mock.calls[0][0]).toMatchObject({ variant: "error", actions: [{ label: "Use JSON backup" }] })
  })

it.each([
  { ...failed, timedOut: true }, { ...failed, code: 3 }, { ...failed, code: 4 },
  failed, ok("bad JSON"), output(sample, { ...added, kind: "unexpected" }),
])("rejects helper errors and invalid data without revealing raw output or partially importing", async result => {
  const h = setup("windows", "arm64", "C:/apps/gui")
  h.start.mockResolvedValue(result)
  await h.run()
  expect(h.Toast.Show.mock.calls[0][0]).toMatchObject({ variant: "error", actions: [{ label: "Use JSON backup" }] })
  expect(JSON.stringify(h.Toast.Show.mock.calls)).not.toContain("private details")
  expect(h.Dialog.PromptAsync).not.toHaveBeenCalled()
  expect(h.Dialog.ConfirmAsync).not.toHaveBeenCalled()
  expect(h.bookmarks.items).toEqual([saved])
})

it.each([{ ...failed, code: 2 }, output()])("handles empty or missing v1 stores without a write", async result => {
  const h = setup("windows", "arm64", "C:/app/gui")
  h.start.mockResolvedValue(result)
  await h.run()
  expect(h.start).toHaveBeenCalledOnce()
  expect(h.Toast.Show.mock.calls[0][0]).toMatchObject({
    title: "No v1 bookmarks found.", actions: [{ label: "Use JSON backup" }],
  })
  expect(h.Dialog.PromptAsync).not.toHaveBeenCalled()
  expect(h.Dialog.ConfirmAsync).not.toHaveBeenCalled()
  expect(h.bookmarks.items).toEqual([saved])
  expect(h.values.size).toBe(0)
})
