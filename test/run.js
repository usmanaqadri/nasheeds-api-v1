"use strict";

const { globSync, mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { spawnSync } = require("node:child_process");

const root = resolve(__dirname, "..");
const directories = ["controllers", "models", "routes", "services", "utils", "test"];
const requested = new Set(process.argv.slice(2));
const files = globSync(directories.map(dir => dir + "/**/*.test.js"), { cwd: root }).sort()
  .filter(file => !requested.size || requested.has(file));
if (requested.size && files.length !== requested.size) throw new Error("Unknown test path");
if (!files.length) throw new Error("No backend tests discovered");

// Separate processes isolate require caches, globals and clocks. Only the
// launcher can spawn children. Each test process gets its own scratch area.
for (const file of files) {
  const scratch = mkdtempSync(join(tmpdir(), "dhikrpedia-test-"));
  try {
    console.log("\n" + file);
    const result = spawnSync(process.execPath, [
      "--permission",
      ...[...directories, "node_modules", "package.json"].map(name =>
        "--allow-fs-read=" + join(root, name)),
      "--allow-fs-read=" + scratch,
      "--allow-fs-write=" + scratch,
      "--require", join(__dirname, "support/isolate.js"),
      "--unhandled-rejections=strict",
      "--test-timeout=5000", join(root, file),
    ], {
      cwd: root,
      env: { NODE_ENV: "test", TZ: "UTC", HOME: scratch, TMPDIR: scratch, TEMP: scratch, TMP: scratch },
      stdio: "inherit",
      timeout: 20000,
      killSignal: "SIGKILL",
    });
    if (result.error || result.status !== 0) {
      console.error("Failed:", file, result.error?.code || result.signal || result.status);
      process.exitCode = 1;
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
