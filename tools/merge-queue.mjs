/**
 * The merge queue. Gates a seam branch in a scratch clone, and optionally lands it
 * on main only if every gate is green.
 *
 *   node tools/merge-queue.mjs seam/ui seam/audio      # gate branches, print a table
 *   node tools/merge-queue.mjs --land seam/ui          # merge into main, push only if green
 *   node tools/merge-queue.mjs --shots seam/ui         # also run the headless screenshots
 *   node tools/merge-queue.mjs --main                  # gate current main as-is
 *
 * The primary working tree is never modified except by a fast-forward pull after a
 * successful land. Exit code 0 means every branch gated green.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";

const REPO = "https://github.com/alexkuz2014/Gameapk.git";
const ROOT = path.join(os.homedir(), ".capy", "work", "mq");

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith("--")));
const branches = argv.filter((a) => !a.startsWith("--"));
const LAND = flags.has("--land");
const SHOTS = flags.has("--shots");

function run(cmd, args, cwd) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, shell: process.platform === "win32" }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: `${stdout ?? ""}${stderr ?? ""}` });
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function scratchFor(name) {
  const slug = name.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const dir = path.join(ROOT, slug);
  fs.mkdirSync(ROOT, { recursive: true });
  if (!fs.existsSync(path.join(dir, ".git"))) {
    fs.rmSync(dir, { recursive: true, force: true });
    const clone = await run("git", ["clone", "--quiet", REPO, dir], ROOT);
    if (!clone.ok) throw new Error(`clone failed: ${clone.out}`);
  } else {
    await run("git", ["fetch", "--quiet", "--all", "--prune"], dir);
  }
  return dir;
}

async function checkout(dir, ref) {
  const fetched = await run("git", ["fetch", "--quiet", "origin", ref], dir);
  const target = fetched.ok ? `origin/${ref}` : ref;
  const co = await run("git", ["checkout", "--quiet", "--force", "--detach", target], dir);
  if (!co.ok) return { ok: false, why: `cannot check out ${ref}: ${(co.out.trim().split("\n")[0] || "unknown error")}` };
  await run("git", ["reset", "--quiet", "--hard", target], dir);
  await run("git", ["clean", "-xdfq", "-e", "node_modules"], dir);
  return { ok: true, head: (await run("git", ["rev-parse", "--short", "HEAD"], dir)).out.trim() };
}

const failingTests = (out) =>
  [...out.matchAll(/^ *[×✗] (.*?)(?: \d+ms)?$/gm)].map((m) => m[1].trim()).slice(0, 8);

const PORT = 4173;

async function portFree() {
  return !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true).catch(() => false));
}

function killTree(child) {
  if (!child || child.killed) return;
  if (process.platform === "win32" && child.pid) {
    // npm spawns vite in a child process; killing npm alone leaves the server up
    try {
      execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      return;
    } catch {
      /* fall through to child.kill */
    }
  }
  child.kill("SIGKILL");
}

async function previewAndShots(dir) {
  // A leaked preview from a previous gate would serve another clone's dist and make
  // this gate lie, so refuse to start on an occupied port.
  if (!(await portFree())) {
    throw new Error(`port ${PORT} is already in use — kill the stray preview server before gating with --shots`);
  }
  const server = spawn("npm", ["run", "preview"], { cwd: dir, shell: true, stdio: "ignore" });
  try {
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      if (!(await portFree())) break;
    }
    const shots = await run("npm", ["run", "shots"], dir);
    return shots.ok;
  } finally {
    killTree(server);
    for (let i = 0; i < 10 && !(await portFree()); i++) await sleep(300);
  }
}

async function gate(dir) {
  const report = { install: "—", test: "—", build: "—", check: "—", shots: "—", failures: [] };

  const ci = await run("npm", ["ci", "--no-audit", "--no-fund"], dir);
  report.install = ci.ok ? "ok" : "FAIL";
  if (!ci.ok) {
    report.failures.push(`npm ci: ${ci.out.trim().split("\n").slice(-3).join(" / ")}`);
    return report;
  }

  const test = await run("npm", ["test"], dir);
  report.test = test.ok ? "ok" : "FAIL";
  if (!test.ok) {
    const names = failingTests(test.out);
    report.failures.push(...(names.length ? names.map((n) => `test: ${n}`) : ["test: suite failed to run"]));
  }

  const build = await run("npm", ["run", "build"], dir);
  report.build = build.ok ? "ok" : "FAIL";
  if (!build.ok) report.failures.push(`build: ${build.out.trim().split("\n").slice(-4).join(" / ")}`);

  const check = await run("npm", ["run", "check"], dir);
  report.check = check.ok ? "ok" : "FAIL";
  if (!check.ok) report.failures.push(`check: ${check.out.trim().split("\n").slice(-3).join(" / ")}`);

  if (SHOTS && build.ok) {
    try {
      report.shots = (await previewAndShots(dir)) ? "ok" : "FAIL";
      if (report.shots === "FAIL") report.failures.push("shots: console or page error (see renders/)");
    } catch (e) {
      report.shots = "FAIL";
      report.failures.push(`shots: ${String(e.message ?? e)}`);
    }
  }
  return report;
}

const green = (r) =>
  ["install", "test", "build", "check"].every((k) => r[k] === "ok") && (r.shots === "—" || r.shots === "ok");

async function main() {
  if (!branches.length && !flags.has("--main")) {
    console.error("usage: node tools/merge-queue.mjs [--land] [--shots] <branch...> | --main");
    process.exit(2);
  }
  const targets = flags.has("--main") ? ["main"] : branches;
  const rows = [];

  for (const branch of targets) {
    const row = { branch, head: "—", install: "—", test: "—", build: "—", check: "—", shots: "—", verdict: "RED", failures: [] };
    let dir;
    try {
      dir = await scratchFor(branch);
    } catch (e) {
      row.verdict = "NO CLONE";
      row.failures.push(String(e.message ?? e));
      rows.push(row);
      continue;
    }

    const co = await checkout(dir, branch);
    if (!co.ok) {
      row.verdict = "NO BRANCH";
      row.failures.push(co.why);
      rows.push(row);
      continue;
    }
    row.head = co.head;

    if (LAND) {
      await run("git", ["checkout", "--quiet", "-B", "candidate", "origin/main"], dir);
      const merge = await run("git", ["merge", "--no-ff", "--no-edit", `origin/${branch}`], dir);
      if (!merge.ok) {
        const conflicts = (await run("git", ["diff", "--name-only", "--diff-filter=U"], dir)).out.trim().split("\n").filter(Boolean);
        row.verdict = "CONFLICT";
        row.failures.push(...(conflicts.length ? conflicts.map((f) => `conflict: ${f}`) : [merge.out.trim().split("\n").slice(-3).join(" / ")]));
        await run("git", ["merge", "--abort"], dir);
        rows.push(row);
        continue;
      }
      row.head = (await run("git", ["rev-parse", "--short", "HEAD"], dir)).out.trim();
    }

    Object.assign(row, await gate(dir));
    row.verdict = green(row) ? (LAND ? "LANDED" : "GREEN") : "RED";

    if (LAND && green(row)) {
      const push = await run("git", ["push", "--quiet", "origin", "HEAD:main"], dir);
      if (!push.ok) {
        row.verdict = "PUSH FAILED";
        row.failures.push(`push: ${push.out.trim().split("\n").slice(-2).join(" / ")}`);
      } else {
        const primary = process.cwd();
        await run("git", ["fetch", "--quiet", "origin"], primary);
        const ff = await run("git", ["merge", "--ff-only", "--quiet", "origin/main"], primary);
        row.failures.push(ff.ok ? "primary worktree fast-forwarded" : "primary worktree NOT fast-forwarded");
      }
    }
    rows.push(row);
  }

  const pad = (v, n) => String(v).padEnd(n);
  console.log("");
  console.log(
    ` ${pad("branch", 22)} ${pad("head", 9)} ${pad("install", 8)} ${pad("test", 6)} ${pad("build", 7)} ${pad("check", 7)} ${pad("shots", 6)} verdict`,
  );
  console.log(" " + "-".repeat(80));
  for (const r of rows) {
    console.log(
      ` ${pad(r.branch, 22)} ${pad(r.head, 9)} ${pad(r.install, 8)} ${pad(r.test, 6)} ${pad(r.build, 7)} ${pad(r.check, 7)} ${pad(r.shots, 6)} ${r.verdict}`,
    );
  }

  const notes = rows.filter((r) => r.failures.length);
  if (notes.length) {
    console.log("");
    for (const r of notes) {
      console.log(`${r.branch}:`);
      for (const f of r.failures) console.log(`  - ${f}`);
    }
  }

  const allGreen = rows.every((r) => ["GREEN", "LANDED"].includes(r.verdict));
  process.exit(allGreen ? 0 : 1);
}

await main();
