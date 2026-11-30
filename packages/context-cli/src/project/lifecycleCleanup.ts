import { lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { readProductionStage } from "./productionStageStore.js";
import { dispatchProductionStage, productionCapabilitiesSchema } from "./productionStage.js";
import { assertRequiredArticlesReviewed } from "./indexerRequiredArticleReview.js";
import { readCandidateRecords } from "./candidateLedger.js";
import { readProjectCloseStatus } from "./close.js";
import { clearCompletedProduction } from "./productionCleanup.js";
import { APPROVED_REVISION_PATH } from "./maintenanceStorage.js";
import {
  CANDIDATE_SNAPSHOT_ROOT,
  INDEXER_RUNTIME_ROOT,
  LIFECYCLE_ROOT,
  REVIEW_ACTION_ROOT,
  REVIEW_ARCHIVE_ROOT,
  REVIEW_RUNTIME_ROOT,
  STRUCTURE_REPORT_ROOT,
} from "./lifecyclePaths.js";

/** Archived review directories kept, newest first. */
export const REVIEW_ARCHIVE_KEEP = 5;

/** A completed task's review reports stay readable: the review directory moves to
 * review-archive/<completion time>/ and only the newest few archives are kept.
 * Archiving is best effort; the cleanup below removes whatever could not move. */
export async function archiveReviewReports(projectRoot: string, now = new Date()): Promise<string | undefined> {
  const source = join(projectRoot, REVIEW_RUNTIME_ROOT);
  try {
    if (!(await lstat(source)).isDirectory() || !(await readdir(source)).some(name => name.endsWith(".html"))) return undefined;
    const archive = join(projectRoot, REVIEW_ARCHIVE_ROOT);
    await mkdir(archive, { recursive: true });
    const id = now.toISOString().replace(/[:.]/gu, "-");
    // Same millisecond: a zero-padded suffix past the highest one, even when older ones
    // were evicted, so names still sort in completion order.
    const same = (await readdir(archive)).filter(item => item === id || item.startsWith(`${id}-`));
    const last = Math.max(-1, ...same.map(item => item === id ? 0 : Number(item.slice(id.length + 1)) || 0));
    const name = last < 0 ? id : `${id}-${String(last + 1).padStart(4, "0")}`;
    await rename(source, join(archive, name));
    const kept = (await readdir(archive)).sort().reverse();
    for (const old of kept.slice(REVIEW_ARCHIVE_KEEP)) await rm(join(archive, old), { recursive: true, force: true });
    return join(REVIEW_ARCHIVE_ROOT, name);
  } catch { return undefined; }
}

const COMPLETED_RUNTIME_PATHS = [
  LIFECYCLE_ROOT,
  REVIEW_RUNTIME_ROOT,
  REVIEW_ACTION_ROOT,
  STRUCTURE_REPORT_ROOT,
  CANDIDATE_SNAPSHOT_ROOT,
  INDEXER_RUNTIME_ROOT,
] as const;

/** `archiveReview: false` (rollback) discards unapproved review reports instead of archiving them. */
export async function clearCompletedLifecycle(projectRoot: string, options: { discardUnfinishedProduction?: boolean; archiveReview?: boolean } = {}): Promise<void> {
  const production = await readProductionStage(projectRoot);
  if (production && !options.discardUnfinishedProduction) {
    if (production.delivery) throw new TypeError("Partial delivery must retain the production stage and its unfinished tasks; finish the build or explicitly resume writing.");
    // Review of an interrupting revision does not authorize deleting production.
    // Enforce this at the deletion boundary, regardless of the caller's owner.
    if (dispatchProductionStage(production, productionCapabilitiesSchema.parse({})).state !== "ended") {
      throw new TypeError("Production still has unfinished work; keep its files and follow context status --format json.");
    }
    const candidates = await readCandidateRecords(projectRoot);
    await assertRequiredArticlesReviewed(projectRoot, candidates);
    if (candidates.some(candidate => candidate.status === "draft") || (await readProjectCloseStatus(projectRoot)).state !== "ready") {
      throw new TypeError("Review and close must complete before production cleanup; run context status --format json");
    }
  }
  if (options.archiveReview !== false) await archiveReviewReports(projectRoot);
  // Keep the current compile/revision/rollback pointer until every other task
  // artifact has been removed. A failed cleanup must still block a new task.
  for (const path of COMPLETED_RUNTIME_PATHS) {
    if (path !== INDEXER_RUNTIME_ROOT) await rm(join(projectRoot, path), { recursive: true, force: true });
  }
  const indexer = join(projectRoot, INDEXER_RUNTIME_ROOT);
  const entries = await readdir(indexer).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const name of entries) if (name !== "candidate-compile") {
    await rm(join(indexer, name), { recursive: true, force: true });
  }
  const compile = join(indexer, "candidate-compile");
  const compiled = await readdir(compile).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const name of compiled) if (name !== "current.json") {
    await rm(join(compile, name), { recursive: true, force: true });
  }
  await rm(join(compile, "current.json"), { force: true });
  // Empty directory removal is cosmetic; no task state remains at this point.
  await rm(indexer, { recursive: true, force: true });
  // Production goes before the revision/rollback pointer: if its cleanup fails,
  // the remaining pointer keeps the task open and a retry finishes it.
  if (production) await clearCompletedProduction(projectRoot, production);
  await rm(join(projectRoot, APPROVED_REVISION_PATH), { force: true });
}
