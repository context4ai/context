import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archiveReviewReports, clearCompletedLifecycle, REVIEW_ARCHIVE_KEEP } from "../project/lifecycleCleanup.js";
import { REVIEW_ARCHIVE_ROOT, REVIEW_RUNTIME_ROOT } from "../project/lifecyclePaths.js";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

test("a completed task's review reports move to the archive, which keeps only the newest few", async () => {
  const root = await mkdtemp(join(tmpdir(), "review-archive-"));
  roots.push(root);
  for (let task = 0; task < REVIEW_ARCHIVE_KEEP + 2; task++) {
    await mkdir(join(root, REVIEW_RUNTIME_ROOT), { recursive: true });
    await writeFile(join(root, REVIEW_RUNTIME_ROOT, "guides.html"), `<p>task ${task}</p>`);
    await writeFile(join(root, REVIEW_RUNTIME_ROOT, "guides.scope.json"), "{}");
    await clearCompletedLifecycle(root);
    await expect(readdir(join(root, REVIEW_RUNTIME_ROOT))).rejects.toThrow();
  }
  const archived = (await readdir(join(root, REVIEW_ARCHIVE_ROOT))).sort();
  expect(archived).toHaveLength(REVIEW_ARCHIVE_KEEP);
  expect(await readFile(join(root, REVIEW_ARCHIVE_ROOT, archived.at(-1)!, "guides.html"), "utf8")).toBe(`<p>task ${REVIEW_ARCHIVE_KEEP + 1}</p>`);
  expect(await readFile(join(root, REVIEW_ARCHIVE_ROOT, archived[0]!, "guides.html"), "utf8")).toBe("<p>task 2</p>");
  // A task without a report archives nothing.
  await clearCompletedLifecycle(root);
  expect(await readdir(join(root, REVIEW_ARCHIVE_ROOT))).toHaveLength(REVIEW_ARCHIVE_KEEP);
});

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "review-archive-"));
  roots.push(root);
  return root;
}
async function report(root: string, text: string) {
  await mkdir(join(root, REVIEW_RUNTIME_ROOT), { recursive: true });
  await writeFile(join(root, REVIEW_RUNTIME_ROOT, "guides.html"), text);
}

test("archives of the same millisecond keep their completion order", async () => {
  const root = await workspace();
  const now = new Date("2026-11-30T00:00:00.000Z");
  for (let task = 0; task < 12; task++) { await report(root, `task ${task}`); await archiveReviewReports(root, now); }
  const archived = (await readdir(join(root, REVIEW_ARCHIVE_ROOT))).sort();
  expect(archived).toHaveLength(REVIEW_ARCHIVE_KEEP);
  expect(await readFile(join(root, REVIEW_ARCHIVE_ROOT, archived.at(-1)!, "guides.html"), "utf8")).toBe("task 11");
  expect(await readFile(join(root, REVIEW_ARCHIVE_ROOT, archived[0]!, "guides.html"), "utf8")).toBe("task 7");
});

test("a failed archive still cleans the review directory, and a rollback discards reports", async () => {
  const root = await workspace();
  await mkdir(join(root, ".tmp/context-runtime"), { recursive: true });
  await writeFile(join(root, REVIEW_ARCHIVE_ROOT), "occupied");
  await report(root, "unarchivable");
  await clearCompletedLifecycle(root);
  await expect(readdir(join(root, REVIEW_RUNTIME_ROOT))).rejects.toThrow();
  expect(await readFile(join(root, REVIEW_ARCHIVE_ROOT), "utf8")).toBe("occupied");
  await rm(join(root, REVIEW_ARCHIVE_ROOT));
  await report(root, "rolled back");
  await clearCompletedLifecycle(root, { archiveReview: false });
  await expect(readdir(join(root, REVIEW_RUNTIME_ROOT))).rejects.toThrow();
  await expect(readdir(join(root, REVIEW_ARCHIVE_ROOT))).rejects.toThrow();
});
