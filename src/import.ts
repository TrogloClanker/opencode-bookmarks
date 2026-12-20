import type { Bookmarks } from "./bookmarks"
import { validBookmark, type Library } from "./model"

// Reject the entire import if any entry is invalid. The active v2 store has
// a separate recovery path for unreadable records.
export function decodeLibrary(input: unknown): Library {
  const items = (input as Library | null)?.items
  if (!Array.isArray(items) || !items.every(validBookmark)) throw new Error("Invalid bookmark data")
  return { items }
}

export function readBackup(text: string) {
  const value = JSON.parse(text)
  if (value?.format !== "opencode-response-bookmarks" || value.version !== 1)
    throw new Error("Unrecognized backup format")
  return legacyBookmarks(value)
}

function legacyBookmarks(value: unknown) {
  return decodeLibrary(value).items.map(x => ({
    ...x, server: x.server === "sidecar" ? "local" : x.server,
  }))
}

function quantity(n: number, noun: string) {
  return n + " " + noun + (n === 1 ? "" : "s")
}

export function registerImport(ctx: WindowContext, library: Bookmarks) {
  const { App, Dialog, Toast, Server } = ctx.services
  let busy = false
  let disposed = false
  let recovery: ToastHandle | undefined
  ctx.Disposing.Connect(() => { disposed = true })

  async function fromBackup() {
    const text = await Dialog.PromptAsync({
      title: "Use JSON backup", body: "Paste the contents of your v1 bookmark export to review it.",
      placeholder: "Bookmark export JSON", confirmLabel: "Review",
    })
    if (disposed || !text?.trim()) return
    try { return readBackup(text) }
    catch {
      Toast.Error("Invalid v1 bookmark backup. No bookmarks were imported.")
    }
  }

  function unavailable(title: string, failed = true) {
    recovery = Toast.Show({
      title, variant: failed ? "error" : "default", persistent: true,
      actions: [{ label: "Use JSON backup", run: () => review(true) }],
    })
  }

  async function fromComputer() {
    const result = await import("./reader")
      .then(({ runReader }) => disposed ? undefined : runReader(ctx, () => disposed))
      .catch(() => "Couldn’t start the bookmark reader.")
    if (disposed || result === undefined) return
    if (typeof result === "string") return unavailable(result)
    if (!result.ok) {
      if (result.timedOut) return unavailable("Reading v1 bookmarks timed out.")
      if (result.code === 2) return unavailable("No v1 bookmarks found.", false)
      if (result.code === 3) return unavailable("Couldn’t read the old OpenCode database.")
      if (result.code === 4) return unavailable("The v1 bookmark store exceeds 16 MiB.")
      return unavailable("Couldn’t run the bookmark reader.")
    }
    try {
      const entries = legacyBookmarks(JSON.parse(result.stdout))
      if (entries.length) return entries
    } catch { return unavailable("The v1 bookmark data is invalid.") }
    return unavailable("No v1 bookmarks found.", false)
  }

  function chooseSource() {
    // On 1.21 hosts the rest of the plugin and offline restore still work.
    const supported = App.Platform !== "web" && typeof App.ReadDataBytesAsync === "function" &&
      typeof App.WriteDataFileAsync === "function"
    return Dialog.SelectAsync({
      title: "Import v1 bookmarks",
      body: supported ? "Choose a source. You’ll review the changes before importing." :
        "Import a backup here or use OpenCode Desktop 2.6.4 or newer to read the old database.",
      options: [
        ...(supported ? [{ value: "local", label: "Read from this computer",
          description: "We’ll ask before downloading the optional reader." }] : []),
        { value: "backup", label: "Use JSON backup", description: "Paste an export without downloading anything." },
      ],
    })
  }

  // Direct remote connections also report the session's serverId as "local".
  // A v1 sidecar backup belongs to the local Desktop store.
  function canImport() {
    if (disposed) return false
    if (Server.IsLocal()) return true
    Toast.Info("Switch to your local OpenCode server to import v1 bookmarks.")
    return false
  }

  async function review(backupOnly = false) {
    if (busy || !canImport()) return
    busy = true
    try {
      recovery?.Dismiss()
      recovery = undefined
      const source = backupOnly ? "backup" : await chooseSource()
      if ((source !== "local" && source !== "backup") || !canImport()) return
      const entries = await (source === "local" ? fromComputer() : fromBackup())
      if (!entries || !canImport()) return
      if (!entries.length) {
        Toast.Info("No bookmarks found in this backup.")
        return
      }
      const sessions = new Set(entries.map(b => JSON.stringify([b.server, b.sessionID])))
      const found = "Found " + quantity(entries.length, "bookmark") + " across " + quantity(sessions.size, "session") + "."
      const additions = library.newBookmarks(entries)
      if (!additions.length) {
        Toast.Info("All v1 bookmarks are already saved.", found + " No changes made.")
        return
      }
      const duplicates = entries.length - additions.length
      const ok = await Dialog.ConfirmAsync({
        title: "Import " + quantity(additions.length, "new bookmark") + "?",
        body: found + " " + quantity(duplicates, "duplicate") + " will be skipped. " +
          "Bookmarks go back to their original sessions. Existing edits are kept.",
        confirmLabel: "Import",
      })
      if (!ok || !canImport()) return
      // Import only the reviewed additions. Recheck for concurrent saves.
      const count = library.restore(additions)
      Toast.Success("Imported " + quantity(count, "bookmark"), quantity(entries.length - count, "duplicate") + " skipped")
      // Preserve the migration marker for users returning to the earlier plugin.
      if (source === "local" && !library.newBookmarks(entries).length)
        ctx.services.Store.Value("v1MigrationComplete", false).Set(true)
    } finally { busy = false }
  }
  ctx.AddCommand({ id: "import", title: "Import v1 bookmarks", group: "Bookmarks", run: () => review() })
}
