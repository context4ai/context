import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Set while a refresh runs in batches (`more_batches`): every revision until the last
 * batch, including a standalone one between batches, leaves the version to that batch.
 * Runtime state only; the last batch's update or a version record clears it. */
export const VERSION_DEFERRAL_FILE = join(".tmp", "context-runtime", "version-deferred.json");

export const VERSION_DEFERRAL_MESSAGE = "A refresh is running in batches (more_batches): revisions until its last batch leave the workspace version to that batch. "
  + "An update without more_batches, or context version record, ends the deferral.";

export async function versionDeferred(root: string): Promise<boolean> {
  return stat(join(root, VERSION_DEFERRAL_FILE)).then(() => true, () => false);
}

export async function setVersionDeferral(root: string, deferred: boolean): Promise<void> {
  const path = join(root, VERSION_DEFERRAL_FILE);
  if (!deferred) { await rm(path, { force: true }); return; }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ since: new Date().toISOString() })}\n`);
}
