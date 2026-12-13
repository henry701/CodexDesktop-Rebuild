#!/usr/bin/env node
/**
 * Unit tests for sync-linux-official TEMP_DIR cleanup. No network, no real .deb.
 */
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { cleanupTempDir, withTempDirCleanup } = require("../sync-linux-official");

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}`);
    throw err;
  }
}

function makeBase() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sync-linux-cleanup-"));
}

function seedTemp(base) {
  const temp = path.join(base, "chatgpt-linux-sync");
  fs.mkdirSync(path.join(temp, "linux-x64-extract", "usr", "lib", "chatgpt"), { recursive: true });
  fs.writeFileSync(path.join(temp, "chatgpt_1.0_amd64.deb"), "deb");
  fs.writeFileSync(path.join(temp, "linux-x64-extract", "usr", "lib", "chatgpt", "ChatGPT"), "bin");
  return temp;
}

async function main() {
  console.log("sync-linux-official cleanup");

  await test("cleanup runs on success and removes the .deb and extracted dir", async () => {
    const base = makeBase();
    const temp = seedTemp(base);
    const result = await withTempDirCleanup(async () => {
      assert.ok(fs.existsSync(path.join(temp, "chatgpt_1.0_amd64.deb")));
      return "done";
    }, temp, base);
    assert.strictEqual(result, "done");
    assert.ok(!fs.existsSync(temp));
    fs.rmSync(base, { recursive: true, force: true });
  });

  await test("cleanup runs on thrown error and preserves the original error", async () => {
    const base = makeBase();
    const temp = seedTemp(base);
    const original = new Error("extract failed");
    await assert.rejects(
      withTempDirCleanup(async () => {
        throw original;
      }, temp, base),
      (err) => err === original,
    );
    assert.ok(!fs.existsSync(temp));
    fs.rmSync(base, { recursive: true, force: true });
  });

  await test("cleanup failure warns and does not mask the original error", async () => {
    const base = makeBase();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sync-linux-outside-"));
    const original = new Error("download failed");
    const warnings = [];
    const warn = console.warn;
    console.warn = (msg) => warnings.push(String(msg));
    try {
      await assert.rejects(
        withTempDirCleanup(async () => {
          throw original;
        }, outside, base),
        (err) => err === original,
      );
    } finally {
      console.warn = warn;
    }
    assert.ok(warnings.some((w) => w.includes("temp cleanup failed")));
    assert.ok(fs.existsSync(outside));
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  await test("refuses to delete a path outside baseTmpDir", () => {
    const base = makeBase();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sync-linux-outside-"));
    fs.writeFileSync(path.join(outside, "keep.txt"), "keep");
    assert.throws(() => cleanupTempDir(outside, base), /not a descendant/);
    assert.throws(() => cleanupTempDir(base, base), /not a descendant/);
    assert.throws(() => cleanupTempDir(path.join(base, "..", path.basename(outside)), base), /not a descendant/);
    assert.ok(fs.existsSync(path.join(outside, "keep.txt")));
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  await test("unlinks a symlinked temp dir without deleting its target", () => {
    const base = makeBase();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sync-linux-outside-"));
    fs.writeFileSync(path.join(outside, "keep.txt"), "keep");
    const link = path.join(base, "chatgpt-linux-sync");
    fs.symlinkSync(outside, link);
    assert.strictEqual(cleanupTempDir(link, base), true);
    assert.throws(() => fs.lstatSync(link), { code: "ENOENT" });
    assert.ok(fs.existsSync(path.join(outside, "keep.txt")));
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  await test("does not follow symlinks inside the temp dir", () => {
    const base = makeBase();
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "sync-linux-outside-"));
    const outsideFile = path.join(outsideDir, "keep.txt");
    fs.writeFileSync(outsideFile, "keep");
    fs.mkdirSync(path.join(outsideDir, "nested"));
    fs.writeFileSync(path.join(outsideDir, "nested", "keep.txt"), "keep");
    const temp = seedTemp(base);
    fs.symlinkSync(outsideFile, path.join(temp, "linked-file"));
    fs.symlinkSync(outsideDir, path.join(temp, "linked-dir"));
    cleanupTempDir(temp, base);
    assert.ok(!fs.existsSync(temp));
    assert.ok(fs.existsSync(outsideFile));
    assert.ok(fs.existsSync(path.join(outsideDir, "nested", "keep.txt")));
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  });

  await test("refuses when an ancestor symlink resolves outside baseTmpDir", () => {
    const base = makeBase();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "sync-linux-outside-"));
    fs.mkdirSync(path.join(outside, "chatgpt-linux-sync"));
    fs.writeFileSync(path.join(outside, "chatgpt-linux-sync", "keep.txt"), "keep");
    fs.symlinkSync(outside, path.join(base, "via"));
    assert.throws(() => cleanupTempDir(path.join(base, "via", "chatgpt-linux-sync"), base), /resolves outside/);
    assert.ok(fs.existsSync(path.join(outside, "chatgpt-linux-sync", "keep.txt")));
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  await test("missing temp dir is a no-op", () => {
    const base = makeBase();
    assert.strictEqual(cleanupTempDir(path.join(base, "chatgpt-linux-sync"), base), false);
    fs.rmSync(base, { recursive: true, force: true });
  });

  console.log("all sync-linux-official cleanup tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
