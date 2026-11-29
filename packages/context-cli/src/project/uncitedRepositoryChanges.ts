import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { loadSourcesRegistry } from "@c4a/context";
import { registeredRepository } from "./repoContentPrefetch.js";
import { repositoryAccess, type RemoteRepository } from "./remoteSourceAccess.js";

const execute = promisify(execFile);
const offline = { ...process.env, GIT_NO_LAZY_FETCH: "1" };
const GROUP_LIMIT = 100;
// Lock files and unambiguous generated output never become knowledge on their own.
// Ambiguous names such as build/, out/ or generated/ stay listed for the agent to judge.
const LOCK_FILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|go\.sum|Cargo\.lock|poetry\.lock|Pipfile\.lock|composer\.lock|Gemfile\.lock|uv\.lock)$/u;
const GENERATED = /(?:^|\/)(?:node_modules|dist|coverage|__snapshots__|__generated__)\/|\.(?:min\.(?:js|css)|map|snap)$|\.pb\.go$|_pb2\.py$|\.generated\.[a-z]+$/u;

export interface UncitedChangeGroup { directory: string; added: number; modified: number; deleted: number; new_directory?: true }
export interface UncitedChanges {
  source_ref: string; from: string; to: string;
  groups: UncitedChangeGroup[];
  /** Lock files and generated output left out of the groups. */
  excluded_files: number;
  omitted_groups?: number;
  /** Set when the two commits could not be compared; the changes are then unknown, not absent. */
  unavailable?: string;
  /** What a remote comparison could not establish, such as which directories are new. */
  note?: string;
}

const parent = (path: string) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";

type Comparison = { changes: Array<{ status: string; path: string }>; existing: Set<string> | undefined; note?: string } | { unavailable: string };

async function localComparison(projectRoot: string, registry: Awaited<ReturnType<typeof loadSourcesRegistry>>, sourceRef: string,
  from: string, to: string): Promise<Comparison | undefined> {
  const located = await registeredRepository(projectRoot, registry, sourceRef);
  if (!located) return undefined;
  const git = (args: string[]) => execute("git", ["-C", located.root, ...args],
    { env: offline, timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }).then(value => value.stdout, () => undefined);
  // Paths relative to the source directory, matching citation paths.
  const diff = await git(["diff", "--name-status", "-z", "--no-renames", "--relative", from, to, "--", "."]);
  const oldTrees = await git(["ls-tree", "-r", "-d", "-z", "--name-only", from, "--", "."]);
  if (diff === undefined || oldTrees === undefined) {
    return { unavailable: "The processed and new commits could not be compared in the local checkout, so uncited changes are unknown." };
  }
  const fields = diff.split("\0");
  const changes: Array<{ status: string; path: string }> = [];
  for (let index = 0; index + 1 < fields.length; index += 2) changes.push({ status: fields[index]!, path: fields[index + 1]! });
  return { changes, existing: new Set(oldTrees.split("\0").filter(Boolean)) };
}

/** The same comparison from Sourcegraph: a names-only diff, and the processed commit's
 * directories when the site can list them; otherwise new directories stay unmarked. */
async function remoteComparison(reader: RemoteRepository, from: string, to: string): Promise<Comparison> {
  try {
    const diff = await reader.diffNames(from, to);
    const added = [...new Set(diff.changes.filter(change => change.status === "A").map(change => parent(change.path)).filter(path => path !== "."))];
    const existing = added.length ? await reader.directories(from, added) : new Set<string>();
    const note = [diff.partial, existing ? undefined : "Sourcegraph could not list the processed commit's directories, so new directories are not marked."]
      .filter(Boolean).join(" ");
    return { changes: diff.changes, existing, ...(note ? { note } : {}) };
  } catch (error) {
    return { unavailable: `The processed and new commits could not be compared on Sourcegraph (${error instanceof Error ? error.message : String(error)}), so uncited changes are unknown.` };
  }
}

/** Changed files between the processed and the new commit that no approved page cites,
 * grouped by directory. Reads Git trees only, so partial clones need no downloads.
 * Files under a directory the old commit lacks are grouped under its top new directory. */
export async function uncitedRepositoryChanges(projectRoot: string,
  requests: ReadonlyArray<{ source_ref: string; from: string; to: string; cited: ReadonlySet<string> }>): Promise<UncitedChanges[]> {
  const registry = await loadSourcesRegistry({ rootDir: projectRoot });
  const results: UncitedChanges[] = [];
  for (const request of requests) {
    if (request.from === request.to) continue;
    const name = request.source_ref.startsWith("repo:") ? request.source_ref.slice("repo:".length) : undefined;
    const entry = registry.repos.find(item => item.id === name || item.name === name);
    const access = entry ? await repositoryAccess(projectRoot, request.source_ref, entry) : undefined;
    if (access?.access === "skipped") continue;
    const compared = access?.access === "remote" ? await remoteComparison(access.reader, request.from, request.to)
      : await localComparison(projectRoot, registry, request.source_ref, request.from, request.to);
    if (!compared) continue;
    if ("unavailable" in compared) {
      results.push({ source_ref: request.source_ref, from: request.from, to: request.to, groups: [], excluded_files: 0, unavailable: compared.unavailable });
      continue;
    }
    const { changes, existing, note } = compared;
    const groups = new Map<string, UncitedChangeGroup>();
    let excluded = 0;
    for (const { status, path } of changes) {
      if (request.cited.has(path)) continue;
      if (LOCK_FILE.test(path) || GENERATED.test(path)) { excluded++; continue; }
      let directory = parent(path);
      let fresh = false;
      if (status === "A" && existing) {
        // Climb to the top directory that did not exist before.
        for (let current = directory; current !== "." && !existing.has(current); current = parent(current)) { directory = current; fresh = true; }
      }
      const group = groups.get(directory) ?? { directory, added: 0, modified: 0, deleted: 0, ...(fresh ? { new_directory: true as const } : {}) };
      if (status === "A") group.added++; else if (status === "D") group.deleted++; else group.modified++;
      groups.set(directory, group);
    }
    if (!groups.size && !excluded) continue;
    // New directories first, then by size: the likeliest new knowledge leads.
    const sorted = [...groups.values()].sort((left, right) => Number(Boolean(right.new_directory)) - Number(Boolean(left.new_directory))
      || (right.added + right.modified + right.deleted) - (left.added + left.modified + left.deleted) || left.directory.localeCompare(right.directory));
    results.push({ source_ref: request.source_ref, from: request.from, to: request.to, groups: sorted.slice(0, GROUP_LIMIT),
      excluded_files: excluded, ...(sorted.length > GROUP_LIMIT ? { omitted_groups: sorted.length - GROUP_LIMIT } : {}),
      ...(note ? { note } : {}) });
  }
  return results;
}
