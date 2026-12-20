import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Test the published readers independently of the plugin's current version.
// Only build:readers should ever replace the pinned manifest.
const { tag, readers } = JSON.parse(fs.readFileSync(new URL("../native/readers.json", import.meta.url)))
const dir = fileURLToPath(new URL("../release/" + tag + "/bin/", import.meta.url))
const release = "https://github.com/TrogloClanker/opencode-bookmarks/releases/download/" + tag + "/"

function matches(bytes, asset) {
  return bytes.length === asset.size && createHash("sha256").update(bytes).digest("hex") === asset.sha256
}

fs.mkdirSync(dir, { recursive: true })
for (const asset of readers) {
  const file = path.join(dir, asset.name)
  if (fs.existsSync(file)) {
    if (!matches(fs.readFileSync(file), asset)) throw new Error("Move the mismatched file aside before retrying: " + file)
    console.log("Verified", asset.name)
    continue
  }
  const response = await fetch(release + asset.name, { signal: AbortSignal.timeout(30000) })
  if (response.status !== 200) throw new Error(asset.name + " returned HTTP " + response.status)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!matches(bytes, asset)) throw new Error("Verification failed for " + asset.name)
  fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o755 })
  console.log("Downloaded and verified", asset.name)
}
