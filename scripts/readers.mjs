import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { buildHelpers } from "./native.mjs"

// Only run when preparing a release with new readers. Ordinary source builds
// must use the exact fingerprints of the published files, even on another OS.
const root = fileURLToPath(new URL("../", import.meta.url))
const tag = "v" + JSON.parse(fs.readFileSync(path.join(root, "package.json"))).version
const dir = path.join(root, "release", tag)
await buildHelpers(root, dir)
const files = fs.readdirSync(path.join(dir, "bin")).sort()
if (files.length !== 6) throw new Error("Expected six reader assets")
const readers = files.map(name => {
  const bytes = fs.readFileSync(path.join(dir, "bin", name))
  return { name, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }
})
fs.writeFileSync(path.join(root, "native/readers.json"), JSON.stringify({ tag, readers }, null, 2) + "\n")
console.log("Prepared six separate release assets in", path.join(dir, "bin"))
