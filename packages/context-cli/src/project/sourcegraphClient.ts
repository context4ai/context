import { createHash, randomUUID } from "node:crypto";

/** A failed Sourcegraph request: the HTTP status (0 for a network failure or
 * timeout), the response's `Meta.Code` and any `Retry-After` seconds. */
export class SourcegraphRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly retryAfter?: number,
    readonly detail?: Record<string, unknown>) { super(message); }
}

export interface SourcegraphSite { url: string; token: string }
export interface ScopeAvailability {
  Repository?: string; IndexMode?: string; CodeProvider?: string; CodeHost?: string; Commit?: string;
  Observed: boolean; ContentReady: boolean; IndexReady?: boolean;
  Paths?: Array<{ Path: string; Group?: string; Covered: boolean; ContentReady: boolean; IndexReady?: boolean }>;
  QueuedJobs?: number; RunningJobs?: number; PreviousIndexSeconds?: number; PreviousSyncSeconds?: number;
}
export interface DiffChange { Path: string; ChangeKind: string; OldOID?: string; NewOID?: string; OldMode?: string; NewMode?: string }
export interface RemoteBlob { bytes: Buffer; oid: string; kind: string }
export type BlobFrame = { path: string; blob: RemoteBlob } | { path: string; error: SourcegraphRequestError };
export interface PrepareResult { state?: string; stage?: string; job_id?: string; [key: string]: unknown }

const TIMEOUT_MS = 120_000;
const FULL_COMMIT = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;

/** A response for a full commit must not name another one. */
function requireCommit(requested: string, answered: unknown, status: number): void {
  if (FULL_COMMIT.test(requested) && typeof answered === "string" && answered && answered !== requested) {
    throw new SourcegraphRequestError(`Sourcegraph answered for commit ${answered.slice(0, 12)} instead of ${requested.slice(0, 12)}`, status);
  }
}

/** Git's object id of a blob: sha1("blob <length>\0<bytes>"). */
export function gitBlobId(bytes: Uint8Array): string {
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/** Joins an API root such as https://example.com or https://example.com/sourcegraph with a route. */
export function sourcegraphEndpoint(url: string, route: string): string {
  return `${url.replace(/\/+$/u, "")}${route}`;
}

async function failure(response: Response): Promise<SourcegraphRequestError> {
  let body: { Error?: unknown; error?: unknown; Meta?: { Code?: unknown }; code?: unknown; Detail?: unknown; detail?: unknown } = {};
  try { body = JSON.parse(await response.text()); } catch { /* A proxy may answer with HTML. */ }
  const code = typeof body.Meta?.Code === "string" ? body.Meta.Code : typeof body.code === "string" ? body.code
    : typeof body.error === "string" && /^[A-Z_]+$/u.test(body.error) ? body.error : undefined;
  const header = Number(response.headers.get("retry-after"));
  const message = typeof body.Error === "string" ? body.Error : typeof body.error === "string" ? body.error : response.statusText;
  const detail = body.Detail ?? body.detail;
  return new SourcegraphRequestError(`Sourcegraph answered ${response.status}${code ? ` ${code}` : ""}: ${String(message).slice(0, 300)}`,
    response.status, code, Number.isFinite(header) && header > 0 ? header : undefined,
    detail && typeof detail === "object" ? detail as Record<string, unknown> : undefined);
}

async function send(url: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  let response: Response;
  try { response = await fetchImpl(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch (error) {
    // Never include the request headers: they carry the token.
    throw new SourcegraphRequestError(`Sourcegraph could not be reached (${error instanceof Error ? error.name : "network error"})`, 0);
  }
  if (!response.ok) throw await failure(response);
  return response;
}

/** Exchanges a one-time authorization code from the MCP `authorize_cli` tool for a
 * temporary read-only token. The exchange itself needs no token. */
export async function exchangeSourcegraphCode(host: string, code: string, fetchImpl: typeof fetch = fetch) {
  const response = await send(sourcegraphEndpoint(host, "/auth/cli/exchange"), { method: "POST",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) }, fetchImpl);
  const value = await response.json() as { token?: unknown; expires_at?: unknown; max_expires_at?: unknown };
  if (typeof value.token !== "string" || !value.token) throw new SourcegraphRequestError("Sourcegraph returned no token", response.status);
  return { token: value.token, ...(typeof value.expires_at === "string" ? { expires_at: value.expires_at } : {}),
    ...(typeof value.max_expires_at === "string" ? { max_expires_at: value.max_expires_at } : {}) };
}

/** HTTP routes for reading registered repositories without a checkout. Paths are
 * repository-root relative; every request sends the token as a Bearer header. */
export function createSourcegraphClient(site: SourcegraphSite, fetchImpl: typeof fetch = fetch) {
  let capabilities: Promise<Set<string>> | undefined;
  const headers = (extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${site.token}`, ...extra });
  const post = (route: string, repository: string, body: unknown, extra: Record<string, string> = {}) =>
    send(sourcegraphEndpoint(site.url, `${route}?repo=${encodeURIComponent(repository)}`), { method: "POST",
      headers: headers({ "Content-Type": "application/json", ...extra }), body: JSON.stringify(body) }, fetchImpl);
  const json = async <T>(response: Promise<Response>) => await (await response).json() as T;
  return {
    url: site.url,
    capabilities(): Promise<Set<string>> {
      capabilities ??= send(sourcegraphEndpoint(site.url, "/v1/capabilities"), { headers: headers() }, fetchImpl)
        .then(async response => new Set(((await response.json() as { Operations?: unknown }).Operations as string[] | undefined ?? [])
          .filter(item => typeof item === "string")));
      void capabilities.catch(() => { capabilities = undefined; });
      return capabilities;
    },
    scopeAvailability(repository: string, revision: string, paths: readonly string[]): Promise<ScopeAvailability> {
      return json(post("/v1/repo/scope-availability", repository, { Revision: revision, Paths: paths }));
    },
    /** One page of a names-only diff. */
    diff(repository: string, base: string, head: string, paths: readonly string[] | undefined, after?: string) {
      return json<{ Changes?: DiffChange[]; NextCursor?: string; HasMoreResults?: boolean }>(post("/v1/repo/diff", repository,
        { Base: base, Head: head, First: 1000, ...(after ? { After: after } : {}), ...(paths?.length ? { Paths: paths } : {}), NamesOnly: true }));
    },
    /** One page of every directory below `path` (recursive, trees only). */
    directories(repository: string, revision: string, path: string, after?: string) {
      return json<{ Directories?: string[]; NextCursor?: string; HasMoreResults?: boolean }>(post("/v1/repo/directories", repository,
        { Revision: revision, Path: path, First: 1000, ...(after ? { After: after } : {}) }));
    },
    async blob(repository: string, revision: string, path: string): Promise<RemoteBlob> {
      const response = await post("/v1/repo/blob", repository, { Revision: revision, Path: path });
      requireCommit(revision, response.headers.get("x-sourcegraph-commit"), response.status);
      return { bytes: Buffer.from(await response.arrayBuffer()), oid: response.headers.get("x-sourcegraph-blob-oid") ?? "",
        kind: response.headers.get("x-sourcegraph-kind") ?? "" };
    },
    /** Raw frames: a JSON line {Commit,Count}, then per requested path in order a JSON
     * header line followed by exactly Size bytes, or an error line without a body. */
    async blobs(repository: string, revision: string, paths: readonly string[]): Promise<BlobFrame[]> {
      const response = await post("/v1/repo/blobs", repository, { Revision: revision, Paths: paths });
      const type = response.headers.get("x-sourcegraph-content-type") ?? response.headers.get("content-type") ?? "";
      if (!type.startsWith("application/vnd.sourcegraph.raw-frames")) throw new SourcegraphRequestError(`Sourcegraph returned ${type || "no content type"} instead of raw frames`, response.status);
      const body = Buffer.from(await response.arrayBuffer());
      let offset = 0;
      const line = () => {
        const end = body.indexOf(10, offset);
        if (end < 0) throw new SourcegraphRequestError("Sourcegraph returned incomplete raw frames", response.status);
        const value = JSON.parse(body.subarray(offset, end).toString("utf8")) as Record<string, unknown>;
        offset = end + 1;
        return value;
      };
      const head = line();
      requireCommit(revision, head.Commit, response.status);
      if (head.Count !== paths.length) throw new SourcegraphRequestError("Sourcegraph returned a different number of raw frames", response.status);
      const frames: BlobFrame[] = [];
      for (let index = 0; index < paths.length; index++) {
        const frame = line();
        const path = String(frame.Path ?? "");
        const error = frame.Error as { Code?: unknown; Message?: unknown } | undefined;
        if (error) {
          const code = typeof error.Code === "string" ? error.Code : "UNKNOWN";
          frames.push({ path, error: new SourcegraphRequestError(`Sourcegraph could not read the file: ${code}${typeof error.Message === "string" ? ` (${error.Message.slice(0, 200)})` : ""}`, 0, code) });
          continue;
        }
        const size = Number(frame.Size);
        if (!Number.isSafeInteger(size) || size < 0 || offset + size > body.length) throw new SourcegraphRequestError("Sourcegraph returned an incomplete raw frame", response.status);
        frames.push({ path, blob: { bytes: Buffer.from(body.subarray(offset, offset + size)), oid: String(frame.BlobOID ?? ""), kind: String(frame.Kind ?? "") } });
        offset += size;
      }
      if (offset !== body.length) throw new SourcegraphRequestError("Sourcegraph returned trailing bytes after raw frames", response.status);
      return frames;
    },
    /** One page of the remote's branches and tags with the commits they point at; independent of indexing. */
    refs(repository: string, after?: string) {
      return json<{ refs?: Array<{ name?: string; ref?: string; kind?: string; commit?: string }>; next_cursor?: string; has_more?: boolean;
        catalog?: { state?: string; truncated?: boolean } }>(send(
        sourcegraphEndpoint(site.url, `/v1/repo/refs?repo=${encodeURIComponent(repository)}&kind=all&first=100${after ? `&after=${encodeURIComponent(after)}` : ""}`),
        { headers: headers() }, fetchImpl));
    },
    /** The state and error of one preparation job, from the repository view; undefined once it is no longer listed. */
    async job(repository: string, jobId: string): Promise<{ state?: string; error?: string } | undefined> {
      const view = await json<{ jobs?: Array<{ job_id?: string; state?: string; error?: string }> }>(send(
        sourcegraphEndpoint(site.url, `/v1/repo/availability?repo=${encodeURIComponent(repository)}`), { headers: headers() }, fetchImpl));
      return view.jobs?.find(item => item.job_id === jobId);
    },
    /** Content-only preparation of a full commit. A new key per attempt: replaying a key
     * returns its original job, which would repeat an earlier failure. */
    prepareContent(repository: string, commit: string, group?: string): Promise<PrepareResult> {
      return json(post("/api/admin/v1/repo/prepare", repository, { kind: "content", commit, ...(group ? { group } : {}) },
        { "Idempotency-Key": randomUUID() }));
    },
  };
}
export type SourcegraphClient = ReturnType<typeof createSourcegraphClient>;
