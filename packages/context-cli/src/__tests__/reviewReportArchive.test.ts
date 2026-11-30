import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearCompletedLifecycle, REVIEW_ARCHIVE_KEEP } from "../project/lifecycleCleanup.js";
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
