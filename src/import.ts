import { keyOf, type Bookmarks } from "./bookmarks"
import { legacyBookmarks, readBackup, type Bookmark } from "./model"

// Desktop does not expose __dirname. Ask only the app's local server, scoped
// to our private directory so the current project cannot select the executable.
async function helperFolder(ctx: WindowContext, stopped: () => boolean) {
  const { App, Server } = ctx.services
  const scope = App.PluginDataDir()
  if (!scope) return
  const lookup = () => Server.RequestAsync("GET", "/api/plugin/gui?id=" + Server.EncodeUri(ctx.id),
    null, { server: "local", directory: scope, timeout: 10 })
  // On first use, the local server can answer 404 while it is still loading
  // global plugins for this scope. Retry discovery only, never the import.
  let res = await lookup()
  for (const delay of [250, 500, 1000, 2000]) {
    if (stopped() || (res.status !== 404 && res.status !== 503)) break
    await new Promise<void>(resolve => setTimeout(resolve, delay))
    if (stopped()) return
    res = await lookup()
  }
  const data = res.json?.data
  if (!res.ok || typeof data?.directory !== "string" || typeof data.manifest !== "string") return
  const normalize = (s: string) => App.Platform === "windows" ? s.replace(/\\/g, "/") : s
  const dir = normalize(data.directory)
  const absolute = App.Platform === "windows" ? /^[A-Za-z]:\//.test(dir) : /^\/[^/]/.test(dir)
  if (!absolute || !dir.endsWith("/gui") || /\/\.\.?\//.test(dir) || dir.includes("\0")) return
  if (normalize(data.manifest) !== dir + "/plugin.toml") return
  return dir + "/bin/read-v1-"
}

async function readNative(ctx: WindowContext, stopped: () => boolean): Promise<Bookmark[] | string | undefined> {
  const { App, Process } = ctx.services
  let result: ProcessOutput
  try {
    const os = App.Platform
    const folder = os === "web" ? undefined : await helperFolder(ctx, stopped)
    if (stopped()) return
    if (!folder) return "Couldn’t locate the installed Bookmarks plugin."
    const run = (suffix: string) => Process.RunAsync({
      program: folder + suffix, args: ["--read-v1"], timeout: 10,
    })
    if (os === "windows") {
      // Windows can emulate x64 on ARM. Try native ARM first, falling back
      // only if the OS could not start it, never on a database error.
      result = await run("windows-arm64.exe")
      if (!stopped() && !result.ok && result.code == null && !result.timedOut && result.error)
        result = await run("windows-x64.exe")
    } else {
      const machine = await Process.RunAsync({ program: "/usr/bin/uname", args: ["-m"], timeout: 3 })
      if (stopped()) return
      const arch = machine.stdout.trim()
      if (!machine.ok || !["arm64", "aarch64", "x86_64"].includes(arch))
        return "Unable to identify a supported CPU for import."
      result = await run(os + (arch === "x86_64" ? "-x64" : "-arm64"))
    }
  } catch {
    return "Couldn’t start the bookmark reader."
  }
  if (!result.ok) {
    if (result.timedOut) return "Reading v1 bookmarks timed out."
    if (result.code === 2) return []
    if (result.code === 3) return "Couldn’t read the old OpenCode database."
    if (result.code === 4) return "The v1 bookmark store exceeds 16 MiB."
    return "Couldn’t run the bundled bookmark reader."
  }
  try { return legacyBookmarks(JSON.parse(result.stdout)) }
  catch { return "The v1 bookmark data is invalid." }
}

function quantity(n: number, noun: string) {
  return n + " " + noun + (n === 1 ? "" : "s")
}

export function registerImport(ctx: WindowContext, library: Bookmarks) {
  const { Dialog, Store, Toast } = ctx.services
  const complete = Store.Value<boolean>("v1MigrationComplete", false)
  let busy = false
  let disposed = false
  let recovery: ToastHandle | undefined
  ctx.Disposing.Connect(() => { disposed = true })

  // Share an in-flight lookup with the command. Keep only the normalized keys
  // for menu visibility, never a second copy of the user's titles and previews.
  const changed = ctx.CreateSignal()
  let keys: string[] | undefined
  let pending: ReturnType<typeof readNative> | undefined

  function hasMissing() {
    if (!keys?.length) return false
    const saved = new Set(library.items.map(keyOf))
    return keys.some(key => !saved.has(key))
  }

  // Only a nonempty native snapshot can establish a full migration. A JSON
  // export may contain just a subset. Later deletions must never undo this.
  function rememberCompletion() {
    if (!keys?.length || hasMissing()) return
    complete.Set(true)
    keys = undefined
  }

  function scan() {
    if (!pending) {
      pending = readNative(ctx, () => disposed).then(result => {
        if (!disposed && !complete.Get() && Array.isArray(result)) {
          keys = result.map(keyOf)
          rememberCompletion()
          changed.Fire()
        }
        return result
      }).finally(() => { pending = undefined })
    }
    return pending
  }

  async function check() {
    if (disposed || complete.Get()) return
    if (keys) return rememberCompletion()
    await scan()
  }

  function visible() {
    complete.Version()
    changed.Version()
    return !complete.Get() && hasMissing()
  }

  async function fromBackup() {
    const text = await Dialog.PromptAsync({
      title: "Use JSON backup", body: "Paste the contents of your v1 bookmark export to review it.",
      placeholder: "Bookmark export JSON", confirmLabel: "Review",
    })
    if (disposed || !text?.trim()) return
    try { return readBackup(text) }
    catch {
      Toast.Error("Invalid v1 bookmark backup. No bookmarks were imported.")
      return
    }
  }

  async function fromNative() {
    let progress: ToastHandle | undefined
    const timer = setTimeout(() => {
      if (!disposed) progress = Toast.Show({ title: "Looking for v1 bookmarks…", persistent: true })
    }, 350)
    try {
      const result = await scan()
      if (disposed || result === undefined) return
      if (Array.isArray(result) && result.length) return result
      const failed = typeof result === "string"
      recovery = Toast.Show({
        title: failed ? result : "No v1 bookmarks found.",
        variant: failed ? "error" : "default", persistent: true,
        actions: [{ label: "Use JSON backup", run: () => review(fromBackup) }],
      })
    } finally { clearTimeout(timer); progress?.Dismiss() }
  }

  async function review(load: () => Promise<Bookmark[] | undefined>) {
    if (busy || disposed) return
    busy = true
    try {
      recovery?.Dismiss()
      recovery = undefined
      const entries = await load()
      if (!entries || disposed) return
      if (!entries.length) {
        Toast.Info("No bookmarks found in this backup.")
        return
      }
      const sessions = new Set(entries.map(b => JSON.stringify([b.server, b.sessionID])))
      const found = "Found " + quantity(entries.length, "bookmark") + " across " + quantity(sessions.size, "session") + "."
      const additions = library.newBookmarks(entries)
      if (!additions.length) {
        Toast.Info("All v1 bookmarks are already saved.", found + " No changes made.")
        rememberCompletion()
        return
      }
      const duplicates = entries.length - additions.length
      const ok = await Dialog.ConfirmAsync({
        title: "Import " + quantity(additions.length, "new bookmark") + "?",
        body: found + " " + quantity(duplicates, "duplicate") + " will be skipped. " +
          "Bookmarks go back to their original sessions. Existing edits are kept.",
        confirmLabel: "Import",
      })
      if (!ok || disposed) return
      // Never restore an unreviewed duplicate deleted in another window.
      // import() checks again for items saved while the review was open.
      const count = library.import(additions)
      Toast.Success("Imported " + quantity(count, "bookmark"), quantity(entries.length - count, "duplicate") + " skipped")
      rememberCompletion()
    } finally { busy = false }
  }
  const run = () => review(fromNative)
  ctx.AddCommand({ id: "import", title: "Import v1 bookmarks", group: "Bookmarks", run })
  return { check, visible, run }
}
