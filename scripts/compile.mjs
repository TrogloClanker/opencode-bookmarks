import fs from "node:fs"
import { buildSync } from "esbuild"
import ts from "typescript"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json")))
const manifest = fs.readFileSync(path.join(root, "src/plugin.toml"), "utf8")
if (!manifest.includes(`id = "${pkg.name}"`) || !manifest.includes(`version = "${pkg.version}"`))
  throw new Error("Check plugin.toml against package.json")

// Both packages use the same plugin ID and v2 stores. Only the optional
// entry point registers the import command and needs privileged services.
const importerManifest = 'capabilities = ["process", "network"]\n' + manifest +
  '\n[[stores]]\nname = "v1MigrationComplete"\n'

export function compileGui(output, { importer = false } = {}) {
  fs.mkdirSync(path.join(output, "icons"), { recursive: true })
  const entry = importer ? "init-importer.ts" : "init.ts"
  for (const name of fs.readdirSync(path.join(root, "src"))) {
    const file = path.join(root, "src", name)
    if (name.endsWith(".svg")) fs.copyFileSync(file, path.join(output, "icons", name))
    if (!name.endsWith(".ts") || name === "reader.ts") continue
    if ((name === "init.ts" || name === "init-importer.ts") && name !== entry) continue
    if (name === "import.ts" && !importer) continue
    const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: false },
      fileName: name,
    })
    const target = name === entry ? "init.js" : name.replace(/\.ts$/, ".js")
    fs.writeFileSync(path.join(output, target), outputText)
  }
  fs.writeFileSync(path.join(output, "plugin.toml"), importer ? importerManifest : manifest)
  if (!importer) return

  // The host can't resolve npm imports. Ship the verifier and the pinned
  // asset metadata with the plugin, independently of the optional binaries.
  buildSync({
    absWorkingDir: root, preserveSymlinks: true,
    entryPoints: [path.join(root, "src/reader.ts")], outfile: path.join(output, "reader.js"),
    bundle: true, format: "cjs", platform: "browser", target: "es2022",
  })
  fs.writeFileSync(path.join(output, "THIRD-PARTY-NOTICES.txt"), [
    "Bundled JavaScript compiled from @aws-crypto/sha256-js",
    "Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.",
    fs.readFileSync(path.join(root, "node_modules/@aws-crypto/sha256-js/LICENSE"), "utf8"),
  ].join("\n"))
}
