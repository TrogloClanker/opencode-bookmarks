import { expect, it, vi } from "vitest"
import { keyOf } from "../src/bookmarks"
import { registerImport } from "../src/import"
import { tag } from "../native/readers.json"
import { promptBookmark, sample } from "./fixtures"
import { host } from "./host"

// Exercise the real digest code without needing native artifacts to run unit tests.
vi.mock("../native/readers.json", async importOriginal => {
  const pins = await importOriginal<typeof import("../native/readers.json")>()
  return { ...pins, readers: pins.readers.map(({ name }) => ({
    name, size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  })) }
})
const good = new Uint8Array([97, 98, 99]) // SHA-256 test vector "abc"
const wrong = new Uint8Array([97, 98, 100])
const saved = { ...sample, server: "local", title: "Keep me", color: "red" as const }
const added = { ...promptBookmark, color: "cyan", pinned: true, manualPosition: 2 }
const other = { ...sample, sessionID: "different", server: "remote" }
const ok = (stdout: string): ProcessOutput => ({ ok: true, code: 0, stdout, stderr: "", timedOut: false })
const output = (...items: unknown[]) => ok(JSON.stringify({ items }))
const failed = { ...ok(""), ok: false, code: undefined, error: "private details" }
const response = { ok: true, status: 200, bytes: good }
const backup = (items: unknown[]) => JSON.stringify({ version: 1, format: "opencode-response-bookmarks", items })

function setup(platform = "macos", machine = "arm64", h = host([saved])) {
  const { App, Http, Process, Dialog, Toast } = h.services
  App.Platform = platform
  if (platform === "windows") App.PluginDataDir.mockReturnValue("C:\\A B\\bookmarks")
  const cache = new Map<string, Uint8Array>()
  const reader = vi.fn(async () => output(sample, added, added, other))
  App.ReadDataBytesAsync.mockImplementation(async file => cache.get(file) ?? null)
  App.WriteDataFileAsync.mockImplementation(async (file, bytes) => {
    cache.set(file, bytes)
    return { ok: true }
  })
  Http.FetchAsync.mockResolvedValue(response)
  Process.RunAsync.mockImplementation(async ({ program }) => {
    if (program === "/usr/bin/uname" || program === "cmd.exe") return ok(machine + "\n")
    if (program === "/bin/chmod") return ok("")
    return reader()
  })
  Dialog.SelectAsync.mockResolvedValue("local")
  Dialog.ConfirmAsync.mockResolvedValue(true)
  registerImport(h.ctx, h.bookmarks)
  return { ...h, App, Http, Dialog, Toast, reader, cache, start: Process.RunAsync,
    run: () => h.commands.import.run() }
}

function expectOffline(h: ReturnType<typeof setup>) {
  expect(h.read).not.toHaveBeenCalled()
  expect(h.start).not.toHaveBeenCalled()
  expect(h.Http.FetchAsync).not.toHaveBeenCalled()
  expect(h.App.PluginDataDir).not.toHaveBeenCalled()
  expect(h.App.ReadDataBytesAsync).not.toHaveBeenCalled()
  expect(h.App.WriteDataFileAsync).not.toHaveBeenCalled()
}

it.each([true, false])("blocks remote imports even with a local routed ID (live %s)", async live => {
  const h = setup()
  h.routed.serverId = "local"
  h.services.Server.IsLive = () => live
  h.services.Server.IsLocal.mockReturnValue(false)
  await h.run()
  expect(h.Toast.Info).toHaveBeenCalledWith(expect.stringContaining("local OpenCode server"))
  expect(h.Dialog.SelectAsync).not.toHaveBeenCalled()
  expectOffline(h)
  expect(h.bookmarks.items).toEqual([saved])
})

it("rechecks the connection after confirming a JSON import", async () => {
  const h = setup()
  h.Dialog.SelectAsync.mockResolvedValue("backup")
  h.Dialog.PromptAsync.mockResolvedValue(backup([added]))
  h.Dialog.ConfirmAsync.mockImplementation(async () => {
    h.services.Server.IsLocal.mockReturnValue(false)
    return true
  })
  await h.run()
  expect(h.bookmarks.items).toEqual([saved])
  expect(h.Toast.Success).not.toHaveBeenCalled()
  expectOffline(h)
})

it.each([null, "cancel", "unknown"])("does nothing until an explicit choice (%s)", async choice => {
  const h = setup()
  expect(Object.keys(h.commands)).toEqual(["import"])
  expect(h.Dialog.SelectAsync).not.toHaveBeenCalled()
  h.Dialog.SelectAsync.mockResolvedValue(choice)
  await h.run()
  expectOffline(h)
  expect(h.Dialog.SelectAsync.mock.calls[0][0].options.map((o: DialogSelectOption) => o.value))
    .toEqual(["local", "backup"])
  expect(h.Dialog.ConfirmAsync).not.toHaveBeenCalled()
  expect(h.Toast.Show).not.toHaveBeenCalled()
  expect(h.bookmarks.items).toEqual([saved])
})

it("declining a download leaves the library and cache untouched and never prompts again on its own", async () => {
  const h = setup()
  h.Dialog.ConfirmAsync.mockResolvedValueOnce(false)
  await h.run()
  expect(h.Dialog.ConfirmAsync).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    title: "Download bookmark reader?", confirmLabel: "Download and run", body: expect.stringContaining("GitHub"),
  }))
  expect(h.Http.FetchAsync).not.toHaveBeenCalled()
  expect(h.App.WriteDataFileAsync).not.toHaveBeenCalled()
  expect(h.reader).not.toHaveBeenCalled()
  expect(h.Toast.Show).not.toHaveBeenCalled()
  expect(h.bookmarks.items).toEqual([saved])
  expect(h.values.size).toBe(0)
  await h.run()
  expect(h.reader).toHaveBeenCalledOnce()
})

it.each([true, false])("restores JSON directly without a reader (file APIs available %s)", async available => {
  const h = setup()
  if (!available) Object.assign(h.App, { Version: "2.6.3", WriteDataFileAsync: undefined })
  h.Dialog.SelectAsync.mockResolvedValue("backup")
  h.Dialog.PromptAsync.mockResolvedValue(backup([sample, added, added]))
  h.Dialog.ConfirmAsync.mockResolvedValueOnce(false)
  await h.run()
  expect(h.bookmarks.items).toEqual([saved])
  await h.run()
  expect(h.bookmarks.items).toEqual([{ ...added, server: "local" }, saved])
  if (available) expectOffline(h)
  else {
    expect(h.Dialog.SelectAsync.mock.calls[0][0].options.map((o: DialogSelectOption) => o.value))
      .toEqual(["backup"])
    expect(h.Http.FetchAsync).not.toHaveBeenCalled()
    expect(h.start).not.toHaveBeenCalled()
  }
  expect(h.values.size).toBe(0)
})

it.each([
  ["macos", "arm64", "macos-arm64"], ["macos", "x86_64", "macos-x64"],
  ["linux", "aarch64", "linux-arm64"], ["linux", "x86_64", "linux-x64"],
  ["windows", "PROCESSOR_ARCHITECTURE=ARM64", "windows-arm64.exe"],
  ["windows", "PROCESSOR_ARCHITECTURE=AMD64", "windows-x64.exe"],
  ["windows", "PROCESSOR_ARCHITECTURE=AMD64\r\nPROCESSOR_ARCHITEW6432=ARM64\r", "windows-arm64.exe"],
])("downloads only the selected reader for %s %s and rechecks the cache offline", async (platform, arch, suffix) => {
  const h = setup(platform, arch)
  const file = "read-v1-" + suffix
  const root = platform === "windows" ? "C:/A B/bookmarks" : "/app/data/bookmarks"
  const path = root + "/" + tag + "-" + file
  h.Http.FetchAsync.mockImplementation(async () => {
    expect(h.Dialog.ConfirmAsync).toHaveBeenCalledOnce()
    return response
  })
  h.Dialog.ConfirmAsync.mockResolvedValueOnce(true).mockResolvedValue(false)
  await h.run()
  expect(h.Http.FetchAsync).toHaveBeenCalledExactlyOnceWith({
    url: "https://github.com/TrogloClanker/opencode-bookmarks/releases/download/" + tag + "/" + file,
    method: "GET", responseType: "bytes", timeout: 30,
  })
  expect(h.App.WriteDataFileAsync).toHaveBeenCalledExactlyOnceWith(tag + "-" + file, good)
  expect(h.App.ReadDataBytesAsync).toHaveBeenCalledTimes(2)
  if (platform !== "windows") expect(h.start).toHaveBeenCalledWith({
    program: "/bin/chmod", args: ["700", path], timeout: 3,
  })
  expect(h.start).toHaveBeenLastCalledWith({ program: path, args: ["--read-v1"], timeout: 10 })
  expect(h.bookmarks.items).toEqual([saved])
  await h.run()
  expect(h.App.ReadDataBytesAsync).toHaveBeenCalledTimes(3)
  expect(h.Http.FetchAsync).toHaveBeenCalledOnce()
  expect(h.reader).toHaveBeenCalledTimes(2)
  expect(h.Dialog.ConfirmAsync.mock.calls.map(([spec]) => spec.confirmLabel)).toEqual(["Download and run", "Import", "Import"])
})

it("never runs a corrupt cache entry or repairs it without consent", async () => {
  const h = setup()
  h.cache.set(tag + "-read-v1-macos-arm64", wrong)
  h.Dialog.ConfirmAsync.mockResolvedValueOnce(false)
  await h.run()
  expect(h.Dialog.ConfirmAsync.mock.calls[0][0].title).toMatch(/Replace unverified/)
  expect(h.Http.FetchAsync).not.toHaveBeenCalled()
  expect(h.reader).not.toHaveBeenCalled()
  await h.run()
  expect(h.Http.FetchAsync).toHaveBeenCalledOnce()
  expect(h.reader).toHaveBeenCalledOnce()
})

it.each(["", "relative/path", "//host/share", "/folder/../bin", "/app/./dir", "/path\0"])(
  "rejects invalid data folder %s before starting any process", async dir => {
    const h = setup()
    h.App.PluginDataDir.mockReturnValue(dir)
    await h.run()
    expect(h.start).not.toHaveBeenCalled()
    expect(h.Http.FetchAsync).not.toHaveBeenCalled()
  })

it.each([["linux", "i686"], ["windows", "PROCESSOR_ARCHITECTURE=x86"], ["macos", "not a cpu"]])(
  "does not guess or download on an unsupported %s CPU", async (os, arch) => {
    const h = setup(os, arch)
    await h.run()
    expect(h.Http.FetchAsync).not.toHaveBeenCalled()
    expect(h.reader).not.toHaveBeenCalled()
    expect(h.Dialog.ConfirmAsync).not.toHaveBeenCalled()
  })

it.each([undefined, new Uint8Array(), new Uint8Array([97]), wrong])(
  "rejects missing, truncated or incorrect response bytes before writing", async bytes => {
    const h = setup()
    h.Http.FetchAsync.mockResolvedValue({ ...response, bytes })
    await h.run()
    expect(h.App.WriteDataFileAsync).not.toHaveBeenCalled()
    expect(h.reader).not.toHaveBeenCalled()
    expect(h.bookmarks.items).toEqual([saved])
    expect(h.toast.Dismiss).toHaveBeenCalledOnce()
  })

it.each(["denied", "network", "http", "write", "tamper", "chmod"])(
  "offers a local backup on %s failure without running a reader or retrying", async problem => {
    const h = setup()
    if (problem === "denied") h.App.ReadDataBytesAsync.mockRejectedValue(new Error("private details"))
    if (problem === "network") h.Http.FetchAsync.mockRejectedValue(new Error("private details"))
    if (problem === "http") h.Http.FetchAsync.mockResolvedValue({ ...response, ok: false, status: 404 })
    if (problem === "write") h.App.WriteDataFileAsync.mockResolvedValue({ ok: false, error: "private details" })
    if (problem === "tamper") h.App.ReadDataBytesAsync.mockResolvedValueOnce(null).mockResolvedValueOnce(wrong)
    if (problem === "chmod") h.start.mockResolvedValueOnce(ok("arm64")).mockResolvedValueOnce(failed)
    h.Dialog.PromptAsync.mockResolvedValue(backup([sample, added, added]))
    await h.run()
    expect(h.Toast.Show.mock.calls.at(-1)?.[0]).toMatchObject({
      variant: "error", actions: [{ label: "Use JSON backup" }],
    })
    expect(JSON.stringify(h.Toast.Show.mock.calls)).not.toContain("private details")
    expect(h.start.mock.calls.some(([spec]) => spec.args?.includes("--read-v1"))).toBe(false)
    expect(h.Dialog.PromptAsync).not.toHaveBeenCalled()
    expect(h.bookmarks.items).toEqual([saved])
    const fetches = h.Http.FetchAsync.mock.calls.length
    await h.toastAction("Use JSON backup")
    expect(h.Http.FetchAsync).toHaveBeenCalledTimes(fetches)
    expect(h.bookmarks.items).toEqual([{ ...added, server: "local" }, saved])
    expect(h.values.size).toBe(0)
  })

it("reviews exactly the additions, normalizing the local server and duplicates before counting", async () => {
  const h = setup()
  h.Dialog.ConfirmAsync.mockResolvedValueOnce(true).mockImplementation(async (dialog: DialogConfirmSpec) => {
    expect(h.bookmarks.items).toEqual([saved])
    expect(dialog.title).toBe("Import 2 new bookmarks?")
    expect(dialog.body).toContain("4 bookmarks across 2 sessions. 2 duplicates")
    return true
  })
  await h.run()
  expect(h.read).not.toHaveBeenCalled()
  expect(h.bookmarks.items).toHaveLength(3)
  expect(h.bookmarks.items).toContainEqual(saved)
  expect(h.bookmarks.items).toContainEqual({ ...added, server: "local" })
  expect(h.bookmarks.items).toContainEqual(other)
  expect(h.Toast.Success).toHaveBeenCalledWith("Imported 2 bookmarks", "2 duplicates skipped")
  expect(h.values.get("v1MigrationComplete")).toBe(true)
  const previous = h.bookmarks.items
  await h.run()
  expect(h.bookmarks.items).toBe(previous)
  expect(h.Dialog.ConfirmAsync).toHaveBeenCalledTimes(2)
  expect(h.Toast.Info).toHaveBeenCalledWith(expect.stringContaining("already saved"), expect.any(String))
})

it("preserves the migration marker across deletion and allows an explicit restore after restart", async () => {
  const h = setup()
  await h.run()
  const key = keyOf({ ...added, server: "local" })
  h.bookmarks.remove(key)
  h.disposing.Fire()
  const restarted = setup("macos", "arm64", host([...h.bookmarks.items], new Map(h.values)))
  expectOffline(restarted)
  expect(restarted.values.get("v1MigrationComplete")).toBe(true)
  expect(restarted.bookmarks.find(key)).toBeUndefined()
  await restarted.run()
  expect(restarted.bookmarks.find(key)).toEqual({ ...added, server: "local" })
  expect(restarted.bookmarks.items).toContainEqual(saved)
})

it.each([null, " ", "not JSON", "{}", backup([]), backup([added, { ...other, color: "invalid" }])])(
  "never merges a cancelled, empty or invalid backup", async text => {
    const h = setup()
    h.Dialog.SelectAsync.mockResolvedValue("backup")
    h.Dialog.PromptAsync.mockResolvedValue(text)
    await h.run()
    expectOffline(h)
    expect(h.Dialog.ConfirmAsync).not.toHaveBeenCalled()
    expect(h.bookmarks.items).toEqual([saved])
    expect(h.values.size).toBe(0)
  })

it("ignores recovery actions after unloading", async () => {
  const h = setup()
  h.reader.mockResolvedValue(output())
  await h.run()
  h.disposing.Fire()
  await h.toastAction("Use JSON backup")
  expect(h.Dialog.PromptAsync).not.toHaveBeenCalled()
})

it.each(["selection", "download", "consent", "merge"])("stops after unloading during %s and ignores a second click", async stage => {
  const h = setup()
  if (stage === "selection") h.Dialog.SelectAsync.mockImplementation(async () => { h.disposing.Fire(); return "local" })
  if (stage === "consent") h.Dialog.ConfirmAsync.mockImplementation(async () => { h.disposing.Fire(); return true })
  if (stage === "download") h.Http.FetchAsync.mockImplementation(async () => { h.disposing.Fire(); return response })
  if (stage === "merge") h.Dialog.ConfirmAsync.mockResolvedValueOnce(true).mockImplementation(async () => {
    h.disposing.Fire()
    return true
  })
  await Promise.all([h.run(), h.run()])
  expect(h.Dialog.SelectAsync).toHaveBeenCalledOnce()
  if (stage !== "merge") {
    expect(h.App.WriteDataFileAsync).not.toHaveBeenCalled()
    expect(h.reader).not.toHaveBeenCalled()
  }
  if (stage === "selection" || stage === "consent") expect(h.Http.FetchAsync).not.toHaveBeenCalled()
  expect(h.bookmarks.items).toEqual([saved])
})

it("does not restore duplicates removed during review or overwrite a concurrent save", async () => {
  const h = setup()
  const fresh = { ...other, title: "just saved" }
  h.Dialog.ConfirmAsync.mockResolvedValueOnce(true).mockImplementation(async () => {
    h.bookmarks.forget(saved.server, saved.sessionID)
    h.bookmarks.add(fresh)
    return true
  })
  await h.run()
  expect(h.bookmarks.items).toEqual([{ ...added, server: "local" }, fresh])
  expect(h.values.size).toBe(0)
})

it.each([
  { ...failed, timedOut: true }, { ...failed, code: 3 }, { ...failed, code: 4 },
  failed, ok("bad JSON"), output(sample, { ...added, kind: "unexpected" }),
])("rejects reader errors and invalid data without revealing raw output or partially importing", async result => {
  const h = setup()
  h.reader.mockResolvedValue(result)
  await h.run()
  expect(h.Toast.Show.mock.calls.at(-1)?.[0]).toMatchObject({ variant: "error", actions: [{ label: "Use JSON backup" }] })
  expect(JSON.stringify(h.Toast.Show.mock.calls)).not.toContain("private details")
  expect(h.Dialog.PromptAsync).not.toHaveBeenCalled()
  expect(h.Dialog.ConfirmAsync).toHaveBeenCalledOnce()
  expect(h.bookmarks.items).toEqual([saved])
})

it.each([{ ...failed, code: 2 }, output()])("handles empty or missing v1 stores without a write", async result => {
  const h = setup()
  h.reader.mockResolvedValue(result)
  await h.run()
  expect(h.reader).toHaveBeenCalledOnce()
  expect(h.Toast.Show.mock.calls.at(-1)?.[0]).toMatchObject({
    title: "No v1 bookmarks found.", actions: [{ label: "Use JSON backup" }],
  })
  expect(h.Dialog.PromptAsync).not.toHaveBeenCalled()
  expect(h.Dialog.ConfirmAsync).toHaveBeenCalledOnce()
  expect(h.bookmarks.items).toEqual([saved])
  expect(h.values.size).toBe(0)
})
