import type { SourcesRegistry } from "@c4a/context";
import { ContextError } from "../lib/errors.js";
import { ErrorCategory } from "../lib/cliFeedback.js";
import { ExitCode } from "../types/exitCode.js";
import { reuseCommandValue } from "./commandReadCache.js";
import { SourceReadError, SourceUnavailableError } from "./gitObjectReader.js";
import { createSourcegraphClient, gitBlobId, SourcegraphRequestError, type DiffChange, type ScopeAvailability,
  type SourcegraphClient } from "./sourcegraphClient.js";
import { forgetSourcegraphToken, resolveSourcegraphSite, SOURCEGRAPH_AUTHORIZATION_ACTION } from "./sourcegraphAuthorization.js";

export type SourceMode = "local" | "remote" | "auto";
type RepoEntry = SourcesRegistry["repos"][number];
const FULL_COMMIT = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;
const REQUIRED_OPERATIONS = ["diff-metadata", "blob", "scope-availability"];
const BATCH_PATHS = 100;
const SPLIT_DEPTH = 3;
const MAX_BATCH_ROUNDS = 10_000;
const FAILED_JOB_STATES = new Set(["failed", "canceled", "cancelled"]);
export const AUTHORIZATION_REQUIRED = "sourcegraph-authorization-required";

/** Only modes that fall back to a checkout point to one. */
function checkoutFallbackHint(): string {
  return sourceMode() === "remote" ? "." : "; otherwise restore the local checkout.";
}

/** Remote mode skips an unregistered repository by design; say how to read it after all. */
function unregisteredHint(mode: SourceMode): string {
  return mode === "remote" ? " To read it, use auto mode (CONTEXT_SOURCE_MODE=auto), or register the repository on Sourcegraph." : "";
}

/** `--source-mode` (copied into the environment by the CLI) or `CONTEXT_SOURCE_MODE`.
 * Default `local`: repository sources are read from checkouts and nothing is sent anywhere. */
export function sourceMode(): SourceMode {
  const value = process.env.CONTEXT_SOURCE_MODE?.trim() || "local";
  if (value === "local" || value === "remote" || value === "auto") return value;
  throw new ContextError(ExitCode.UserError, `CONTEXT_SOURCE_MODE must be local, remote or auto, not ${JSON.stringify(value)}`,
    { category: ErrorCategory.UserInputInvalid });
}

/** `--source-mode` wins over the environment; child processes inherit it. */
export function applySourceModeOption(value: unknown): void {
  if (value === undefined) return;
  if (value !== "local" && value !== "remote" && value !== "auto") {
    throw new ContextError(ExitCode.UserError, "--source-mode must be local, remote or auto", { category: ErrorCategory.UserInputInvalid });
  }
  process.env.CONTEXT_SOURCE_MODE = value;
}

/** Host and repository name (`group/name`) of a Git remote: scp-like `git@host:group/name.git`, `ssh://`,
 * `https://` or `git://` URLs. The host is lower-cased without port; `.git` and slashes are trimmed. */
export function parseRepositoryRemote(remote: string): { host: string; name: string } | undefined {
  const value = remote.trim();
  let host: string, path: string;
  if (!value.includes("://")) {
    const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/u.exec(value);
    if (!scp) return undefined;
    host = scp[1]!; path = scp[2]!;
  } else {
    try {
      const url = new URL(value);
      if (!["https:", "http:", "ssh:", "git:"].includes(url.protocol)) return undefined;
      host = url.hostname; path = decodeURIComponent(url.pathname);
    } catch { return undefined; }
  }
  const name = path.replace(/^\/+|\/+$/gu, "").replace(/\.git$/u, "").replace(/\/+$/u, "");
  if (!host || !name || name.split("/").some(part => !part || part === "." || part === "..")) return undefined;
  return { host: host.toLowerCase(), name };
}

/** Sourcegraph reports a code host as a URL or a bare host. */
function codeHostName(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try { return new URL(value.includes("://") ? value : `https://${value}`).hostname.toLowerCase(); } catch { return undefined; }
}

const normalizedSubpath = (subpath: string | undefined) => (subpath ?? "").replace(/^\.\/?/u, "").replace(/\/+$/u, "");

export interface RemoteDiff { changes: Array<{ status: string; path: string }>; partial?: string }
export type RepositoryAccess =
  /** `cause` and `reason_code` say why auto mode fell back, without the fallback note. */
  | { access: "local"; reason?: string; cause?: string; reason_code?: string }
  | { access: "remote"; site: string; repository: string; commit: string; reader: RemoteRepository }
  | { access: "skipped"; reason_code: string; reason: string; next_action?: Readonly<Record<string, unknown>> };

/** One record per repository source decided in this command, for command output. */
function accessLog(): Map<string, { source_ref: string; access: string; site?: string; repository?: string; commit?: string; reason_code?: string; reason?: string }> {
  return reuseCommandValue("repository-source-access-log", () => new Map());
}
export function recordedSourceAccess() {
  return [...accessLog().values()].sort((left, right) => left.source_ref.localeCompare(right.source_ref));
}
/** The one authorization step this command needs, if any source waits for it. */
export function recordedSourceAuthorization(): { reason: string; next_action: typeof SOURCEGRAPH_AUTHORIZATION_ACTION } | undefined {
  const waiting = [...accessLog().values()].find(item => item.reason_code === AUTHORIZATION_REQUIRED);
  return waiting ? { reason: waiting.reason!, next_action: SOURCEGRAPH_AUTHORIZATION_ACTION } : undefined;
}

function commandSite(projectRoot: string) {
  return reuseCommandValue("sourcegraph-site", () => resolveSourcegraphSite(projectRoot).then(resolution => ({
    resolution, client: resolution.state === "ready" ? createSourcegraphClient(resolution.site) : undefined })));
}

function requestFailure(error: unknown): SourcegraphRequestError {
  return error instanceof SourcegraphRequestError ? error : new SourcegraphRequestError(error instanceof Error ? error.message : String(error), 0);
}

/** How a request failure reads to the user, with the step that helps. */
function failureText(error: SourcegraphRequestError): string {
  return `${error.message}${error.retryAfter ? ` (retry after ${error.retryAfter} s)` : ""}`;
}

/** Reads one registered repository through Sourcegraph: raw blobs checked against their
 * Git object ids, names-only diffs and directory lists, all mapped to the source's subpath. */
export function createRemoteRepository(client: SourcegraphClient, repository: string, subpath: string, options: {
  operations: ReadonlySet<string>; onUnauthorized?: () => Promise<void>;
}) {
  const prefix = subpath ? `${subpath}/` : "";
  const reads = new Map<string, Promise<Buffer>>();
  type Waiting = { path: string; resolve: (bytes: Buffer) => void; reject: (error: Error) => void };
  const queues = new Map<string, Waiting[]>();
  const running = new Map<string, Promise<void>>();
  let unauthorized = false;
  async function readFailure(error: unknown, commit: string, path: string): Promise<Error> {
    const failed = requestFailure(error);
    if (failed.code === "FILE_NOT_FOUND") return new SourceUnavailableError("The cited file does not exist in the fixed source commit", "source-file-missing");
    if (failed.code === "NOT_A_FILE") return new SourceUnavailableError("The cited source path is not a file", "source-file-type");
    if (failed.status === 401) {
      if (!unauthorized) { unauthorized = true; await options.onUnauthorized?.(); }
      return new SourceReadError(`Sourcegraph rejected the token while reading ${repository}; authorize again, then retry. No citation state was determined.`,
        undefined, SOURCEGRAPH_AUTHORIZATION_ACTION);
    }
    return new SourceReadError(`Sourcegraph could not read ${repository}@${commit.slice(0, 12)}:${prefix}${path}: ${failureText(failed)}. No citation state was determined.`);
  }
  function accept(item: Waiting, commit: string, blob: { bytes: Buffer; oid: string; kind: string }) {
    // A symlink is read as its own blob, exactly like `git cat-file`.
    if (blob.kind !== "file" && blob.kind !== "symlink") item.reject(new SourceReadError(`Sourcegraph returned an unknown object kind for ${repository}:${prefix}${item.path}`));
    else if (!blob.oid || gitBlobId(blob.bytes) !== blob.oid) item.reject(new SourceReadError(`Sourcegraph content of ${repository}@${commit.slice(0, 12)}:${prefix}${item.path} does not match its Git object id; retry the current command.`));
    else item.resolve(blob.bytes);
  }
  async function single(commit: string, item: Waiting) {
    try { accept(item, commit, await client.blob(repository, commit, `${prefix}${item.path}`)); }
    catch (error) { item.reject(await readFailure(error, commit, item.path)); }
  }
  async function drain(commit: string): Promise<void> {
    const queue = queues.get(commit)!;
    for (let round = 0; queue.length; round++) {
      // Every round settles at least one file; the cap only guards against a misbehaving server.
      if (round >= MAX_BATCH_ROUNDS) {
        for (const item of queue.splice(0)) item.reject(new SourceReadError(`Sourcegraph kept deferring reads of ${repository}; retry the current command.`));
        return;
      }
      const batch = queue.splice(0, BATCH_PATHS);
      if (!options.operations.has("blobs")) { await Promise.all(batch.map(item => single(commit, item))); continue; }
      let frames: Awaited<ReturnType<SourcegraphClient["blobs"]>>;
      try { frames = await client.blobs(repository, commit, batch.map(item => `${prefix}${item.path}`)); }
      catch (error) { const failed = await readFailure(error, commit, batch[0]!.path); for (const item of batch) item.reject(failed); continue; }
      const deferred: Waiting[] = [];
      for (const [index, item] of batch.entries()) {
        const frame = frames[index]!;
        if (frame.path !== `${prefix}${item.path}`) { item.reject(new SourceReadError(`Sourcegraph returned ${frame.path} for ${prefix}${item.path}; no citation state was determined.`)); continue; }
        if ("blob" in frame) { accept(item, commit, frame.blob); continue; }
        // The batch byte budget ran out before this file: read it in a later batch.
        if (frame.error.code === "READ_BUDGET_EXCEEDED") { deferred.push(item); continue; }
        item.reject(await readFailure(frame.error, commit, item.path));
      }
      // A batch that settled nothing would repeat itself: read those files one by one.
      if (deferred.length === batch.length) for (const item of deferred) await single(commit, item);
      else queue.unshift(...deferred);
    }
  }
  function schedule(commit: string) {
    if (running.has(commit)) return;
    const task = new Promise<void>(resolve => setTimeout(resolve, 2)).then(() => drain(commit))
      .finally(() => { running.delete(commit); if (queues.get(commit)?.length) schedule(commit); });
    running.set(commit, task);
  }
  return {
    repository, subpath,
    /** Raw bytes of a source-relative path at a fixed commit. */
    read(commit: string, path: string): Promise<Buffer> {
      if (!FULL_COMMIT.test(commit) || /[\0\r\n]/u.test(path) || path.startsWith("/") || path.split("/").some(part => part === "..")) {
        return Promise.reject(new SourceUnavailableError("Source reads require a fixed commit and a repository-relative file path", "source-path-invalid"));
      }
      const key = JSON.stringify([commit, path]);
      let result = reads.get(key);
      if (!result) {
        result = new Promise<Buffer>((resolve, reject) => {
          const queue = queues.get(commit) ?? [];
          queues.set(commit, queue);
          queue.push({ path, resolve, reject });
          schedule(commit);
        });
        reads.set(key, result);
        void result.catch(() => { if (reads.get(key) === result) reads.delete(key); });
      }
      return result;
    },
    /** Names-only changes below the subpath, relative to it like `git diff --relative`.
     * A diff too large for one request is split by subdirectory, a bounded number of levels. */
    async diffNames(base: string, head: string): Promise<RemoteDiff> {
      const changes: DiffChange[] = [];
      const unlisted: string[] = [];
      async function collect(scope: string, depth: number): Promise<void> {
        const page: DiffChange[] = [];
        try {
          let after: string | undefined;
          do {
            const result = await client.diff(repository, base, head, scope ? [scope] : undefined, after);
            page.push(...result.Changes ?? []);
            after = result.HasMoreResults && result.NextCursor ? result.NextCursor : undefined;
          } while (after);
        } catch (error) {
          const failed = requestFailure(error);
          if (failed.code !== "DIFF_TOO_LARGE" || depth >= SPLIT_DEPTH || !options.operations.has("directories")) throw failed;
          const children = new Set<string>();
          for (const commit of [base, head]) {
            // A directory absent from one commit has no children there; any other failure is real.
            for (const directory of await listAll(commit, scope).catch((listing: unknown) => {
              const code = requestFailure(listing).code;
              if (code === "FILE_NOT_FOUND" || code === "NOT_A_DIRECTORY") return [] as string[];
              throw listing;
            })) {
              const child = directory.slice(scope ? scope.length + 1 : 0).split("/")[0];
              if (child) children.add(`${scope ? `${scope}/` : ""}${child}`);
            }
          }
          if (!children.size) throw failed;
          // Files directly in a split directory are not covered by its subdirectories.
          unlisted.push(scope || ".");
          for (const child of [...children].sort()) await collect(child, depth + 1);
          return;
        }
        changes.push(...page);
      }
      await collect(subpath, 0);
      return { changes: changes.filter(change => !prefix || change.Path.startsWith(prefix))
        .map(change => ({ status: change.ChangeKind, path: change.Path.slice(prefix.length) })),
      ...(unlisted.length ? { partial: `The diff was too large for one request and was split by subdirectory; files directly in ${unlisted.map(item => item === "." ? "the source root" : item.slice(prefix.length) || "the source root").join(", ")} were not compared.` } : {}) };
    },
    /** Every directory below the subpath at a commit, relative to it, or undefined when the
     * site cannot list them. A listing too large is split along the given paths' directories. */
    async directories(commit: string, wanted: readonly string[] = []): Promise<Set<string> | undefined> {
      if (!options.operations.has("directories")) return undefined;
      const found = new Set<string>();
      async function list(scope: string, depth: number): Promise<boolean> {
        try { for (const directory of await listAll(commit, scope)) found.add(directory.slice(prefix.length)); if (scope !== subpath) found.add(scope.slice(prefix.length)); return true; }
        catch (error) {
          const failed = requestFailure(error);
          if (failed.code === "FILE_NOT_FOUND" || failed.code === "NOT_A_DIRECTORY") return true;
          if (failed.code !== "DIRECTORY_LIMIT" || depth >= SPLIT_DEPTH) return false;
          // Too large to list means it exists in this commit.
          if (scope !== subpath) found.add(scope.slice(prefix.length));
          const level = (scope ? scope.split("/").length : 0) + 1;
          const children = new Set(wanted.map(path => `${prefix}${path}`).filter(path => !scope || path.startsWith(`${scope}/`))
            .map(path => path.split("/").slice(0, level)).filter(parts => parts.length === level).map(parts => parts.join("/")));
          for (const child of children) if (!await list(child, depth + 1)) return false;
          return true;
        }
      }
      return await list(subpath, 0) ? found : undefined;
    },
  };
  async function listAll(commit: string, path: string): Promise<string[]> {
    const directories: string[] = [];
    let after: string | undefined;
    do {
      const page = await client.directories(repository, commit, path, after);
      directories.push(...page.Directories ?? []);
      after = page.HasMoreResults && page.NextCursor ? page.NextCursor : undefined;
    } while (after);
    return directories;
  }
}
export type RemoteRepository = ReturnType<typeof createRemoteRepository>;

export type RefHead = { state: "head"; ref: string } | { state: "absent" } | { state: "unverifiable"; reason: string }
  | { state: "unauthorized"; reason: string };
const REF_PAGES = 200;
/** Total refs requests while the catalog is still being prepared (the first one and two retries). */
const REF_PREPARING_REQUESTS = 3;

/** Whether a full SHA is the head of a branch or tag on the remote, from Sourcegraph's
 * refs catalog. A catalog still being prepared is retried briefly; one that is
 * truncated, or that cannot be paged to the end, leaves the commit unverified. */
export async function remoteRefHead(projectRoot: string, entry: Pick<RepoEntry, "remote" | "ref">,
  options: { wait?: (seconds: number) => Promise<void> } = {}): Promise<RefHead> {
  const { resolution, client } = await commandSite(projectRoot);
  const remote = parseRepositoryRemote(entry.remote);
  if (!client || !remote) return { state: "unverifiable", reason: "Sourcegraph is not available for this repository." };
  const wait = options.wait ?? (seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000)));
  const cursors = new Set<string>();
  let after: string | undefined;
  for (let page = 0, requests = 0; page < REF_PAGES;) {
    let result: Awaited<ReturnType<SourcegraphClient["refs"]>>;
    try { requests++; result = await client.refs(remote.name, after); }
    catch (error) {
      const failed = requestFailure(error);
      if (failed.status === 401) {
        if (resolution.state === "ready" && resolution.origin === "authorization") {
          await forgetSourcegraphToken(projectRoot);
          return { state: "unauthorized", reason: "Sourcegraph rejected the saved temporary token (expired or revoked)." };
        }
        return { state: "unverifiable", reason: "Sourcegraph rejected SOURCEGRAPH_API_TOKEN." };
      }
      if (failed.code === "REFS_CATALOG_PREPARING" && requests < REF_PREPARING_REQUESTS) { await wait(Math.min(failed.retryAfter ?? 5, 10)); continue; }
      return { state: "unverifiable", reason: `Sourcegraph could not list the branches and tags of ${remote.name}: ${failureText(failed)}.` };
    }
    const head = result.refs?.find(item => item.commit === entry.ref);
    if (head) return { state: "head", ref: head.ref ?? head.name ?? "a branch or tag" };
    if (!result.has_more || !result.next_cursor) {
      return result.catalog?.truncated ? { state: "unverifiable", reason: `Sourcegraph lists only part of the branches and tags of ${remote.name}.` } : { state: "absent" };
    }
    if (cursors.has(result.next_cursor)) break;
    cursors.add(result.next_cursor);
    after = result.next_cursor;
    page++;
  }
  return { state: "unverifiable", reason: `The branches and tags of ${remote.name} could not be listed to the end.` };
}

export interface PrepareOptions { intervalMs?: number; timeoutMs?: number; report?: (line: string) => void }

/** `update --pending` only: make the registered commit readable with a content-only
 * preparation, then wait a bounded time. Limits and refusals are reported, never retried. */
async function prepareCommit(client: SourcegraphClient, repository: string, commit: string, subpath: string,
  availability: ScopeAvailability, options: PrepareOptions): Promise<{ ready: true } | { ready: false; reason: string; unauthorized?: true }> {
  const group = availability.Paths?.find(item => item.Path === subpath)?.Group;
  const seconds = Math.round(availability.PreviousSyncSeconds ?? 0);
  (options.report ?? (line => process.stderr.write(`${line}\n`)))(`[context source] preparing ${repository} at ${commit.slice(0, 12)} on Sourcegraph`
    + `${seconds ? `; the last sync took about ${seconds} s` : ""}`);
  let job: string | undefined;
  try {
    const result = await client.prepareContent(repository, commit, group);
    job = typeof result.job_id === "string" ? result.job_id : undefined;
    if (result.state === "failed") return { ready: false, reason: `Sourcegraph could not prepare ${repository} at ${commit}${job ? ` (job ${job})` : ""}.` };
  } catch (error) {
    const failed = requestFailure(error);
    if (failed.status === 401) return { ready: false, reason: failed.message, unauthorized: true };
    const scope = typeof failed.detail?.scope === "string" ? ` for this ${failed.detail.scope}` : "";
    return { ready: false, reason: `Sourcegraph cannot prepare ${repository} at ${commit} now: ${failed.code ?? failed.status}${scope}`
      + `${failed.retryAfter ? `, retry after ${failed.retryAfter} s` : ""}. ${failed.message}` };
  }
  const deadline = Date.now() + (options.timeoutMs ?? 300_000);
  for (;;) {
    const current = await client.scopeAvailability(repository, commit, [subpath]).catch(() => undefined);
    if (current?.Observed && current.Paths?.find(item => item.Path === subpath)?.ContentReady) return { ready: true };
    // A failed job never makes the commit readable; stop instead of waiting out the bound.
    const state = job ? await client.job(repository, job).catch(() => undefined) : undefined;
    if (state?.state && FAILED_JOB_STATES.has(state.state)) {
      return { ready: false, reason: `Sourcegraph could not prepare ${repository} at ${commit} (job ${job} ${state.state}${state.error ? `: ${state.error.slice(0, 200)}` : ""}).` };
    }
    if (Date.now() >= deadline) break;
    await new Promise(resolve => setTimeout(resolve, options.intervalMs ?? 3000));
  }
  return { ready: false, reason: `Sourcegraph is still preparing ${repository} at ${commit}${job ? ` (job ${job})` : ""}; rerun context update --pending --format json later.` };
}

/** Decides once per command how a repository source is read. `local` mode never
 * reaches the network. `remote` skips a repository Sourcegraph cannot serve; `auto`
 * falls back to the local checkout, except while authorization is pending. Only the
 * registered commit decides readability. */
export async function repositoryAccess(projectRoot: string, sourceRef: string, entry: RepoEntry, options: { prepare?: PrepareOptions } = {}): Promise<RepositoryAccess> {
  const mode = sourceMode();
  if (mode === "local") return { access: "local" };
  // One workspace per command: the decision depends on the registration and the mode only.
  // A later call that may prepare decides again unless the commit is already readable.
  const decisions = reuseCommandValue("repository-source-access", () => new Map<string, Promise<RepositoryAccess>>());
  const key = JSON.stringify([entry.id, entry.remote, entry.ref, entry.subpath ?? "", mode]);
  const previous = decisions.get(key);
  if (previous && (!options.prepare || (await previous).access === "remote")) return previous;
  const decided = decide(projectRoot, entry, mode, options).then(result => {
    accessLog().set(sourceRef, { source_ref: sourceRef, access: result.access,
      ...(result.access === "remote" ? { site: result.site, repository: result.repository, commit: result.commit } : {}),
      ...(result.access === "skipped" ? { reason_code: result.reason_code, reason: result.reason } : {}),
      ...(result.access === "local" && result.reason ? { reason: result.reason } : {}) });
    return result;
  });
  decisions.set(key, decided);
  return decided;
}

async function decide(projectRoot: string, entry: RepoEntry, mode: "remote" | "auto", options: { prepare?: PrepareOptions }): Promise<RepositoryAccess> {
  const unavailable = (reason_code: string, reason: string): RepositoryAccess => mode === "auto"
    ? { access: "local", reason: `${reason} Using the local checkout.`, cause: reason, reason_code }
    : { access: "skipped", reason_code, reason };
  // Authorization is one MCP call away, so even auto mode asks for it rather than
  // falling back to a checkout that may not exist; a refused authorization falls back.
  const authorize = (reason: string): RepositoryAccess => ({ access: "skipped", reason_code: AUTHORIZATION_REQUIRED, reason,
    next_action: SOURCEGRAPH_AUTHORIZATION_ACTION });
  const { resolution, client } = await commandSite(projectRoot);
  if (resolution.state === "authorization-required") return authorize(resolution.reason);
  if (resolution.state === "token-limit") return unavailable("sourcegraph-token-limit", resolution.reason);
  const onUnauthorized = resolution.origin === "authorization" ? () => forgetSourcegraphToken(projectRoot) : async () => undefined;
  const unauthorized = async () => {
    await onUnauthorized();
    return resolution.origin === "authorization"
      ? authorize("Sourcegraph rejected the saved temporary token (expired or revoked).")
      : unavailable("sourcegraph-token-rejected", "Sourcegraph rejected SOURCEGRAPH_API_TOKEN.");
  };
  const remote = parseRepositoryRemote(entry.remote);
  if (!remote) return unavailable("remote-unrecognized", `The registered remote ${entry.remote} does not name a repository.`);
  if (!FULL_COMMIT.test(entry.ref)) return unavailable("source-ref-unpinned", "Remote reads require a full fixed commit.");
  let operations: Set<string>;
  try { operations = await client!.capabilities(); }
  catch (error) {
    const failed = requestFailure(error);
    if (failed.status === 401) return unauthorized();
    return unavailable("sourcegraph-unreachable", `Sourcegraph at ${client!.url} is not usable: ${failureText(failed)}.`);
  }
  if (REQUIRED_OPERATIONS.some(operation => !operations.has(operation))) {
    return unavailable("sourcegraph-unsupported", `Sourcegraph at ${client!.url} does not offer remote reads (${REQUIRED_OPERATIONS.join(", ")}).`);
  }
  const subpath = normalizedSubpath(entry.subpath);
  let availability: ScopeAvailability;
  try { availability = await client!.scopeAvailability(remote.name, entry.ref, [subpath]); }
  catch (error) {
    const failed = requestFailure(error);
    if (failed.status === 401) return unauthorized();
    if (failed.code === "REPOSITORY_NOT_FOUND") return unavailable("repository-not-registered", `${remote.name} is not registered on Sourcegraph at ${client!.url}.${unregisteredHint(mode)}`);
    return unavailable("sourcegraph-scope-unavailable", `Sourcegraph cannot report ${remote.name} at ${entry.ref}: ${failureText(failed)}.`);
  }
  const host = codeHostName(availability.CodeHost);
  if (!host || host !== remote.host) {
    return unavailable("code-host-mismatch", `Sourcegraph's ${remote.name} comes from ${availability.CodeHost ?? "an unknown code host"}, not ${remote.host}.`);
  }
  const scope = availability.Paths?.find(item => item.Path === subpath);
  if (!scope?.Covered) {
    return unavailable("scope-not-covered", `No registered Sourcegraph path group of ${remote.name} contains the whole source directory ${subpath || "(repository root)"}.`);
  }
  if (!availability.Observed || !scope.ContentReady) {
    const prepared = options.prepare && operations.has("prepare-content")
      ? await prepareCommit(client!, remote.name, entry.ref, subpath, availability, options.prepare) : undefined;
    if (prepared && !prepared.ready && prepared.unauthorized) return unauthorized();
    if (!prepared?.ready) {
      return unavailable("revision-unavailable", prepared?.reason ?? `Sourcegraph cannot read ${remote.name} at the registered commit ${entry.ref} yet. `
        + `context update --pending prepares it when the site allows${checkoutFallbackHint()}`);
    }
  }
  return { access: "remote", site: client!.url, repository: remote.name, commit: entry.ref,
    reader: createRemoteRepository(client!, remote.name, subpath, { operations, onUnauthorized }) };
}
