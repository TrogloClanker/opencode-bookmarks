import type { Bookmarks } from "./bookmarks"
import { legacyBookmarks, readBackup } from "./model"

function quantity(n: number, noun: string) {
  return n + " " + noun + (n === 1 ? "" : "s")
}

export function registerImport(ctx: WindowContext, library: Bookmarks) {
  const { App, Dialog, Toast } = ctx.services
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

  async function review(backupOnly = false) {
    if (busy || disposed) return
    busy = true
    try {
      recovery?.Dismiss()
      recovery = undefined
      const source = backupOnly ? "backup" : await chooseSource()
      if (disposed || (source !== "local" && source !== "backup")) return
      const entries = await (source === "local" ? fromComputer() : fromBackup())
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
      // Import only the reviewed additions. Recheck for concurrent saves.
      const count = library.import(additions)
      Toast.Success("Imported " + quantity(count, "bookmark"), quantity(entries.length - count, "duplicate") + " skipped")
      // Preserve the migration marker for users returning to the earlier plugin.
      if (source === "local" && !library.newBookmarks(entries).length)
        ctx.services.Store.Value("v1MigrationComplete", false).Set(true)
    } finally { busy = false }
  }
  ctx.AddCommand({ id: "import", title: "Import v1 bookmarks", group: "Bookmarks", run: () => review() })
}
