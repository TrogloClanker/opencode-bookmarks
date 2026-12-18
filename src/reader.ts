// Desktop supports classes but not the package's ES5 prototype assignments.
import { RawSha256 } from "@aws-crypto/sha256-js/src/RawSha256"
import { tag, readers } from "../native/readers.json"

const release = "https://github.com/TrogloClanker/opencode-bookmarks/releases/download/" + tag + "/"
type Asset = typeof readers[number]

// Desktop exposes the OS but no CPU field. Ask only after the user chooses
// this computer. Never probe architectures by downloading/running a binary.
async function architecture(os: Platform, process: ProcessService) {
  if (os === "windows") {
    // Fixed command with AutoRun disabled. Prefer the native architecture
    // reported for a process running under Windows emulation.
    const result = await process.RunAsync({
      program: "cmd.exe", args: ["/d", "/c", "set PROCESSOR_ARCHITE"], timeout: 3,
    })
    if (!result.ok) return
    const machine = (/^PROCESSOR_ARCHITEW6432=(\w+)\r?$/im.exec(result.stdout)
      ?? /^PROCESSOR_ARCHITECTURE=(\w+)\r?$/im.exec(result.stdout))?.[1].toUpperCase()
    if (machine === "ARM64") return "arm64"
    if (machine === "AMD64") return "x64"
    return
  }
  if (os !== "linux" && os !== "macos") return
  const result = await process.RunAsync({ program: "/usr/bin/uname", args: ["-m"], timeout: 3 })
  if (!result.ok) return
  const machine = result.stdout.trim()
  if (machine === "arm64" || machine === "aarch64") return "arm64"
  if (machine === "x86_64") return "x64"
}

async function verified(bytes: Uint8Array | null | undefined, asset: Asset, stopped: () => boolean) {
  if (!bytes || bytes.byteLength !== asset.size) return false
  // Yield between blocks so the plugin doesn't block the Desktop UI.
  const hash = new RawSha256()
  const block = 64 * 1024
  for (let i = 0; i < bytes.length; i += block) {
    if (i) await new Promise<void>(resolve => setTimeout(resolve, 0))
    if (stopped()) return false
    hash.update(bytes.subarray(i, i + block))
  }
  return Array.from(hash.digest(), b => b.toString(16).padStart(2, "0")).join("") === asset.sha256
}

export async function runReader(ctx: WindowContext, stopped: () => boolean): Promise<ProcessOutput | string | undefined> {
  const { App, Dialog, Process, Toast } = ctx.services
  const os = App.Platform
  const root = App.PluginDataDir()
  const dir = (os === "windows" ? root?.replace(/\\/g, "/") : root)?.replace(/\/$/, "")
  const absolute = os === "windows" ? /^[A-Za-z]:\/[^/]/ : /^\/[^/]/
  if (!dir || !absolute.test(dir) || /\/\.\.?(\/|$)/.test(dir) || dir.includes("\0"))
    return "Couldn’t locate the private bookmark reader folder."

  const arch = await architecture(os, Process)
  if (stopped()) return
  const name = "read-v1-" + os + "-" + arch + (os === "windows" ? ".exe" : "")
  const asset = readers.find(item => item.name === name)
  if (!arch || !asset) return "No bookmark reader is available for this computer."

  // Only a pinned name under the host's private data directory can be run.
  // Never take a URL, executable path or digest from a project or a server.
  const file = tag + "-" + asset.name
  const program = dir + "/" + file
  const cached = await App.ReadDataBytesAsync(file)
  const ready = await verified(cached, asset, stopped)
  if (stopped()) return
  if (!ready) {
    const platform = os === "macos" ? "macOS" : os === "windows" ? "Windows" : "Linux"
    const size = Math.ceil(asset.size / 1000)
    const target = platform + " " + (arch === "arm64" ? "ARM64" : "x64")
    const ok = await Dialog.ConfirmAsync({
      title: cached ? "Replace unverified bookmark reader?" : "Download bookmark reader?",
      body: "The " + target + " reader (" + size + " KB) comes from GitHub. " +
        "Bookmarks will verify and save it, then read the old database locally. Your bookmarks stay on this computer.",
      confirmLabel: "Download and run", cancelLabel: "Cancel",
    })
    if (!ok || stopped()) return
    const progress = Toast.Show({ title: "Downloading bookmark reader…", persistent: true })
    try {
      const response = await ctx.services.Http.FetchAsync({
        url: release + asset.name, method: "GET", responseType: "bytes", timeout: 30,
      })
      if (stopped()) return
      if (!response.ok || response.status !== 200 || !response.bytes) return "Couldn’t download the bookmark reader."
      if (!await verified(response.bytes, asset, stopped)) return "Bookmark reader verification failed."
      if (stopped()) return
      const saved = await App.WriteDataFileAsync(file, response.bytes)
      if (stopped()) return
      if (!saved.ok) return "Couldn’t save the bookmark reader."
      if (!await verified(await App.ReadDataBytesAsync(file), asset, stopped))
        return "Saved bookmark reader verification failed."
    } catch {
      return "Couldn’t download or save the bookmark reader."
    } finally { progress.Dismiss() }
  }
  if (stopped()) return
  if (os !== "windows") {
    const mode = await Process.RunAsync({ program: "/bin/chmod", args: ["700", program], timeout: 3 })
    if (stopped()) return
    if (!mode.ok) return "Couldn’t make the bookmark reader executable."
  }
  return Process.RunAsync({ program, args: ["--read-v1"], timeout: 10 })
}
