#!/usr/bin/env node
/**
 * CHANNEL RUNG — the npm package, exercised the way a stranger consumes it.
 *
 * A test suite is one channel; it is never the artifact's channel. This one
 * packs the real tarball, installs it into a throwaway project with no clone
 * and no source on disk, spawns the installed binary as a child process, and
 * speaks MCP JSON-RPC to it over stdio.
 *
 * It exists because on 2026-07-29 this package had a green suite, a passing
 * smoke, and a binary that could not start: index.ts carried a
 * `#!/usr/bin/env -S npx tsx` shebang, and npm's generated shim resolved
 * `npx-cli.js` inside the CONSUMER's node_modules, which does not exist.
 * Nothing in the repo could have caught that, because nothing ran the artifact.
 *
 * Run: npm run verify:pack
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// fileURLToPath, not import.meta.dirname: the latter is Node 20.11+ and is
// `undefined` on 18, where resolve() then throws ERR_INVALID_ARG_TYPE before
// this script reaches the tarball at all. That made consume(18) fail on the
// PROBE and read as "the package does not support Node 18" — a measurement
// about the instrument, not the artifact (2026-07-30).
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));

// fail() THROWS rather than calling process.exit(): an exit from inside the try
// below skips its finally, which leaked the install directory (and a freshly
// packed tarball) on every failing run.
class ProbeFail extends Error {}
const fail = (m) => {
  throw new ProbeFail(m);
};
const ok = (m) => console.log(`  ok  ${m}`);
// The npm calls run through a shell (npm is a .cmd on Windows), and Node does
// not quote arguments under shell: true, so a path containing a space split in
// two. Quote every path that goes through one.
const q = (p) => `"${p}"`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log(`pack-probe: ${pkg.name}@${pkg.version}`);

// CONSUME-ONLY MODE. With PACK_PROBE_TARBALL set, skip build+pack and exercise a
// tarball someone else produced. This exists so the published package can be
// tested on a Node the BUILD cannot run on: the dev toolchain (vitest, vite)
// declares a higher Node floor than the shipped tarball, which is only dist/
// plus the MCP SDK and may well run lower. A single-stage probe conflated the
// toolchain's floor with the package's, and asserting a floor nobody has
// measured is exactly what this repo keeps catching elsewhere.
const provided = process.env.PACK_PROBE_TARBALL;
let tgz;
let packedHere = false;
let dir;
let child;

/** Wait until `pred()` is true or `ms` passes. */
async function waitFor(pred, ms) {
  const until = Date.now() + ms;
  while (!pred() && Date.now() < until) await sleep(50);
  return pred();
}

/**
 * Stop the server and everything under it. With shell: true the direct child is
 * the shell, and kill() on Windows signals cmd.exe and leaves the node server
 * running; it then holds the install directory, so the teardown's rmSync fails
 * and the directory is left behind. Closing stdin first lets the server exit on
 * its own; the process tree is killed only if it does not.
 */
async function stopChild() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((r) => child.once("exit", r));
  try {
    child.stdin.end();
  } catch {
    /* already closed */
  }
  if (await Promise.race([exited.then(() => true), sleep(5000).then(() => false)])) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGKILL");
  }
  await Promise.race([exited, sleep(3000)]);
}

try {
  if (provided) {
    if (!existsSync(provided)) fail(`PACK_PROBE_TARBALL does not exist: ${provided}`);
    tgz = resolve(provided);
    ok(`consuming prebuilt tarball on node ${process.version}`);
  } else {
    // --- 1. build + pack -----------------------------------------------------
    if (spawnSync("npm", ["run", "build"], { cwd: repo, shell: true }).status !== 0) fail("build");
    const packed = spawnSync("npm", ["pack", "--silent"], { cwd: repo, shell: true, encoding: "utf8" });
    if (packed.status !== 0) fail("npm pack");
    tgz = join(repo, packed.stdout.trim().split("\n").pop().trim());
    packedHere = true;
    ok(`packed ${tgz}`);

    // The tarball must not carry sources, tests or tooling.
    const listing = spawnSync("npm", ["pack", "--dry-run", "--json"], { cwd: repo, shell: true, encoding: "utf8" });
    // npm's --json shape differs by version: an ARRAY of results on older npm,
    // an OBJECT keyed by package name on newer (observed npm 11, 2026-08-22).
    // Some configs also wrap stdout in notice lines. Parse the JSON span and
    // accept either shape.
    const rawListing = listing.stdout;
    const jsonStart = Math.min(...["[", "{"].map((c) => rawListing.indexOf(c)).filter((i) => i >= 0));
    const jsonEnd = Math.max(rawListing.lastIndexOf("]"), rawListing.lastIndexOf("}"));
    if (!Number.isFinite(jsonStart) || jsonEnd < 0) fail("npm pack --dry-run --json produced no JSON");
    const parsedListing = JSON.parse(rawListing.slice(jsonStart, jsonEnd + 1));
    const listingEntry = Array.isArray(parsedListing) ? parsedListing[0] : Object.values(parsedListing)[0];
    const files = listingEntry.files.map((f) => f.path);
    const leaked = files.filter((f) => /^(test|smoke|tsconfig|\.env|server\.ts|index\.ts)/.test(f));
    if (leaked.length) fail(`tarball leaks non-shippable files: ${leaked.join(", ")}`);
    ok(`tarball is ${files.length} files, no sources or tests`);
  }

  // --- 2. install cold, no clone ----------------------------------------------
  dir = mkdtempSync(join(tmpdir(), "packprobe-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "packprobe", version: "1.0.0", private: true }));
  const inst = spawnSync("npm", ["install", "--silent", q(tgz)], { cwd: dir, shell: true, encoding: "utf8" });
  if (inst.status !== 0) fail(`cold install failed: ${inst.stderr?.slice(0, 400)}`);
  ok("installed into a clean project");

  const binName = Object.keys(pkg.bin ?? {})[0];
  if (!binName) fail("package declares no bin — npx cannot run it");

  // Launch through the INSTALLED BIN SHIM, not `node <path>`. This is the whole
  // point: the 2026-07-29 defect lived in the shim, and a probe that spawns the
  // entry file directly bypasses the shebang and passes against a broken package.
  // (That toothless version was written first and caught by mutation-probing it.)
  const isWin = process.platform === "win32";
  const shim = resolve(dir, "node_modules", ".bin", isWin ? `${binName}.cmd` : binName);
  child = spawn(q(shim), [], { stdio: ["pipe", "pipe", "pipe"], cwd: dir, shell: true });
  // A ChildProcess 'error' with no listener (a failed spawn, EPIPE on writing
  // to a dead stdin) is an uncaught exception that escapes this try and skips
  // the finally. Recorded here and reported as a FAIL line instead.
  let spawnError = null;
  const noteError = (e) => {
    spawnError ??= e;
  };
  child.on("error", noteError);
  child.stdin.on("error", noteError);
  let out = "", err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  const send = (o) => {
    if (child.stdin.writable) child.stdin.write(JSON.stringify(o) + "\n");
  };
  const messages = () =>
    out.split("\n").filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const reply = (id) => messages().find((m) => m.id === id);
  const gone = () => child.exitCode !== null || spawnError !== null;

  // The MCP lifecycle, as a host runs it: initialize, wait for its result, send
  // notifications/initialized, and only then make a normal request. A server
  // may refuse anything but ping before the notification.
  send({ jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "pack-probe", version: "1.0.0" } } });
  await waitFor(() => reply(1) || gone(), 10_000);
  const init = reply(1);
  if (spawnError) fail(`the installed binary could not be run: ${spawnError.message}. stderr: ${err.slice(0, 500)}`);
  if (!init?.result) fail(`no initialize response. stderr: ${err.slice(0, 500)}`);
  ok(`initialize -> ${init.result.serverInfo?.name}@${init.result.serverInfo?.version}`);

  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  await waitFor(() => reply(2) || gone(), 10_000);
  const tools = reply(2);
  if (spawnError) fail(`the installed binary failed: ${spawnError.message}. stderr: ${err.slice(0, 500)}`);

  const list = tools?.result?.tools;
  if (!Array.isArray(list) || list.length === 0) {
    fail(`tools/list returned nothing${tools?.error ? ` (error: ${tools.error.message})` : ""}. stderr: ${err.slice(0, 500)}`);
  }
  const malformed = list.filter((t) => !t.name || !t.description || !t.inputSchema);
  if (malformed.length) fail(`tools missing name/description/inputSchema: ${malformed.map((t) => t.name).join(", ")}`);
  ok(`tools/list -> ${list.length}: ${list.map((t) => t.name).join(", ")}`);

  console.log("PASS — the published artifact starts and serves its tools.");
} catch (e) {
  console.error(e instanceof ProbeFail ? `FAIL: ${e.message}` : `FAIL: probe error: ${e?.stack ?? e}`);
  process.exitCode = 1;
} finally {
  // The server is stopped before the directory it runs from is removed.
  // Teardown is best-effort and must never decide the verdict: an EBUSY on a
  // temp directory is not a failure of the artifact under test.
  await stopChild();
  if (dir) {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* leave it to the OS */ }
  }
  // Only remove a tarball WE created; in consume mode it belongs to the caller.
  if (packedHere && tgz) {
    try { rmSync(tgz, { force: true }); } catch { /* ignore */ }
  }
}
