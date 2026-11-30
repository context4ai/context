import { execFileSync } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** A local stand-in for Sourcegraph's remote-read routes, served from a Git repository. */
export interface FakeSourcegraphOptions {
  repo: string;
  repository: string;
  codeHost?: string;
  /** Registered path groups; undefined serves the whole repository (full mode). */
  groups?: string[];
  operations?: string[];
  tokens?: string[];
  /** Commits outside the readable set. */
  unobserved?: Set<string>;
  /** Per repository path: an error answer for blob reads. */
  failures?: Map<string, { status: number; code: string }>;
  /** Paths whose returned blob id is wrong. */
  corrupt?: Set<string>;
  batchBudget?: number;
  maxBlob?: number;
  /** Diff scopes (repository paths, "" for root) too large to answer. */
  diffTooLarge?: Set<string>;
  directoryLimit?: Set<string>;
  /** Per directory path: an error answer for directory lists. */
  directoryErrors?: Map<string, { status: number; code: string }>;
  /** Content preparation: polls until the commit becomes readable, or an error answer. */
  prepare?: { polls: number } | { status: number; code: string; retryAfter?: number; detail?: Record<string, unknown> } | { never: true } | { failed: string };
  /** Raw-frame answers with extra bytes after the last frame. */
  trailing?: boolean;
  /** Blob answers that name another commit. */
  otherCommit?: string;
  /** Remote branches and tags for the refs catalog; `refsPreparing` answers REFS_CATALOG_PREPARING that many times first. */
  refs?: Array<{ name: string; kind: "branch" | "tag"; commit: string }>;
  refsPreparing?: number;
  /** An error answer for every refs request, a truncated catalog, or a cursor that never advances. */
  refsFailure?: { status: number; code: string };
  refsTruncated?: boolean;
  refsRepeatCursor?: boolean;
  /** One-time codes: a token answer or an error answer. */
  codes?: Map<string, { token: string } | { status: number; code: string }>;
}

export interface FakeRequest { method: string; route: string; authorization?: string; body?: unknown; idempotency?: string }

export async function startFakeSourcegraph(options: FakeSourcegraphOptions) {
  const requests: FakeRequest[] = [];
  const pendingPolls = new Map<string, number>();
  const jobs: Array<{ job_id: string; state: string; error?: string }> = [];
  let refsPreparing = options.refsPreparing ?? 0;
  let refsCursor: string | null = null;
  const git = (args: string[], input?: string) => execFileSync("git", ["-C", options.repo, ...args], { maxBuffer: 1 << 26, ...(input ? { input } : {}) });
  const tryGit = (args: string[]) => { try { return git(args); } catch { return undefined; } };
  const groupOf = (path: string) => options.groups?.find(group => path === group || path.startsWith(`${group}/`));
  const observed = (commit: string) => !options.unobserved?.has(commit) && tryGit(["cat-file", "-e", `${commit}^{commit}`]) !== undefined;
  const error = (response: ServerResponse, status: number, code: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
    response.writeHead(status, { "Content-Type": "application/json", ...headers });
    response.end(JSON.stringify({ Error: `fake ${code}`, Meta: { Code: code }, ...extra }));
  };
  const json = (response: ServerResponse, value: unknown, status = 200) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(value));
  };
  function entry(commit: string, path: string): { mode: string; type: string; oid: string } | undefined {
    const listed = tryGit(["ls-tree", "-z", commit, "--", path])?.toString("utf8").split("\0").find(line => line.endsWith(`\t${path}`));
    const match = listed && /^(\d+) (\w+) ([a-f0-9]+)\t/u.exec(listed);
    return match ? { mode: match[1]!, type: match[2]!, oid: match[3]! } : undefined;
  }
  function readable(commit: string, paths: readonly string[]): string | undefined {
    if (!observed(commit)) return "REVISION_NOT_ELIGIBLE";
    if (paths.some(path => options.groups && !groupOf(path))) return "PATH_NOT_REGISTERED";
    return undefined;
  }
  function blob(commit: string, path: string): { status: number; code: string } | { bytes: Buffer; oid: string; kind: string } {
    const failure = options.failures?.get(path);
    if (failure) return failure;
    const found = entry(commit, path);
    if (!found) return { status: 404, code: "FILE_NOT_FOUND" };
    if (found.type !== "blob") return { status: 422, code: "NOT_A_FILE" };
    const bytes = git(["cat-file", "blob", found.oid]);
    if (bytes.length > (options.maxBlob ?? 8 << 20)) return { status: 413, code: "FILE_TOO_LARGE" };
    return { bytes, oid: options.corrupt?.has(path) ? "0".repeat(40) : found.oid, kind: found.mode === "120000" ? "symlink" : "file" };
  }
  type Route = (body: Record<string, unknown>, revision: string, response: ServerResponse) => void;
  const routes: Record<string, Route> = {
    "/v1/repo/scope-availability": (body, revision, response) => {
      const key = revision;
      if (pendingPolls.has(key)) {
        const left = pendingPolls.get(key)! - 1;
        if (left <= 0) { pendingPolls.delete(key); options.unobserved?.delete(key); } else pendingPolls.set(key, left);
      }
      const seen = observed(revision);
      const paths = (body?.Paths as string[] | undefined ?? []).map(path => {
        const group = groupOf(path);
        const covered = !options.groups || group !== undefined;
        return { Path: path, ...(group !== undefined ? { Group: group || "root" } : {}), Covered: covered, ContentReady: seen && covered, IndexReady: false };
      });
      return json(response, { Repository: options.repository, IndexMode: options.groups ? "monorepo" : "full", CodeProvider: "fake",
        CodeHost: options.codeHost ?? "https://code.example.com", ...(seen ? { Commit: revision } : {}), Observed: seen,
        ContentReady: seen && paths.every(path => path.Covered), IndexReady: false, Paths: paths, QueuedJobs: 0, RunningJobs: 0, PreviousSyncSeconds: 2 });
        },
    "/v1/repo/blob": (body, revision, response) => {
      const path = String(body?.Path);
      const failed = readable(revision, [path]);
      if (failed) return error(response, failed === "PATH_NOT_REGISTERED" ? 400 : 404, failed);
      const result = blob(revision, path);
      if ("code" in result) return error(response, result.status, result.code);
      response.writeHead(200, { "Content-Type": "text/plain", "X-Sourcegraph-Content-Type": "application/octet-stream",
        "x-sourcegraph-blob-oid": result.oid, "X-SOURCEGRAPH-KIND": result.kind, "X-Sourcegraph-Commit": options.otherCommit ?? revision });
      return response.end(result.bytes);
        },
    "/v1/repo/blobs": (body, revision, response) => {
      const paths = body?.Paths as string[];
      const failed = readable(revision, []);
      if (failed) return error(response, 404, failed);
      const parts: Buffer[] = [Buffer.from(`${JSON.stringify({ Commit: options.otherCommit ?? revision, Count: paths.length })}\n`)];
      let used = 0;
      for (const path of paths) {
        const result = options.groups && !groupOf(path) ? { status: 400, code: "PATH_NOT_REGISTERED" } : blob(revision, path);
        if (!("code" in result) && used + result.bytes.length > (options.batchBudget ?? 16 << 20)) {
          parts.push(Buffer.from(`${JSON.stringify({ Path: path, Error: { Code: "READ_BUDGET_EXCEEDED", Message: "later" } })}\n`)); continue;
        }
        if ("code" in result) { parts.push(Buffer.from(`${JSON.stringify({ Path: path, Error: { Code: result.code, Message: "fake" } })}\n`)); continue; }
        used += result.bytes.length;
        parts.push(Buffer.from(`${JSON.stringify({ Path: path, Kind: result.kind, BlobOID: result.oid, Size: result.bytes.length })}\n`), result.bytes);
      }
      response.writeHead(200, { "Content-Type": "application/vnd.sourcegraph.raw-frames", "X-Sourcegraph-Commit": revision });
      return response.end(Buffer.concat([...parts, ...options.trailing ? [Buffer.from("extra")] : []]));
        },
    "/v1/repo/diff": (body, revision, response) => {
      const base = String(body?.Base), head = String(body?.Head);
      const paths = body?.Paths as string[] | undefined;
      if (!observed(base) || !observed(head)) return error(response, 404, "REVISION_NOT_ELIGIBLE");
      if (options.diffTooLarge?.has(paths?.[0] ?? "")) return error(response, 422, "DIFF_TOO_LARGE");
      const fields = git(["diff-tree", "-r", "--raw", "--no-renames", "-z", base, head, "--", ...paths ?? []]).toString("utf8").split("\0");
      const changes: Array<Record<string, string>> = [];
      for (let index = 0; index + 1 < fields.length; index += 2) {
        const [oldMode, newMode, oldOid, newOid, kind] = fields[index]!.replace(/^:/u, "").split(" ");
        changes.push({ Path: fields[index + 1]!, ChangeKind: kind!, OldOID: oldOid!, NewOID: newOid!, OldMode: oldMode!, NewMode: newMode! });
      }
      const start = Number(body?.After ?? 0), first = Number(body?.First ?? 100);
      const page = changes.slice(start, start + first);
      return json(response, { BaseCommit: base, HeadCommit: head, Changes: page, HasMoreResults: start + first < changes.length,
        ...(start + first < changes.length ? { NextCursor: String(start + first) } : {}) });
        },
    "/v1/repo/directories": (body, revision, response) => {
      const path = String(body?.Path ?? "");
      if (!observed(revision)) return error(response, 404, "REVISION_NOT_ELIGIBLE");
      if (options.directoryLimit?.has(path)) return error(response, 422, "DIRECTORY_LIMIT");
      const failure = options.directoryErrors?.get(path);
      if (failure) return error(response, failure.status, failure.code);
      const found = path ? entry(revision, path) : { type: "tree" };
      if (!found) return error(response, 404, "FILE_NOT_FOUND");
      if (found.type !== "tree") return error(response, 422, "NOT_A_DIRECTORY");
      const listed = git(["ls-tree", "-r", "-d", "-z", "--name-only", path ? `${revision}:${path}` : `${revision}^{tree}`]).toString("utf8")
        .split("\0").filter(Boolean).map(item => path ? `${path}/${item}` : item).sort();
      const start = Number(body?.After ?? 0), first = Number(body?.First ?? 100);
      return json(response, { Commit: revision, Path: path, Directories: listed.slice(start, start + first), HasMoreResults: start + first < listed.length,
        ...(start + first < listed.length ? { NextCursor: String(start + first) } : {}) });
        },
    "/v1/repo/availability": (_body, _revision, response) => json(response, { name: options.repository, jobs }),
    "/v1/repo/refs": (_body, _revision, response) => {
      if (options.refsFailure) return error(response, options.refsFailure.status, options.refsFailure.code);
      if (refsPreparing > 0) { refsPreparing--; return error(response, 503, "REFS_CATALOG_PREPARING", {}, { "Retry-After": "1" }); }
      if (options.refsRepeatCursor) return json(response, { repo: options.repository, refs: [], has_more: true, next_cursor: "same" });
      const start = Number(refsCursor ?? 0);
      const all = (options.refs ?? []).map(item => ({ ...item, ref: `refs/${item.kind === "tag" ? "tags" : "heads"}/${item.name}` }));
      return json(response, { repo: options.repository, catalog: { state: "ready", truncated: options.refsTruncated === true },
        refs: all.slice(start, start + 2), has_more: start + 2 < all.length,
        ...(start + 2 < all.length ? { next_cursor: String(start + 2) } : {}) });
    },
    "/api/admin/v1/repo/prepare": (body, revision, response) => {
      const prepare = options.prepare ?? { polls: 1 };
      if ("code" in prepare) return error(response, prepare.status, prepare.code, prepare.detail ? { Detail: prepare.detail } : {},
        prepare.retryAfter ? { "Retry-After": String(prepare.retryAfter) } : {});
      if ("polls" in prepare) pendingPolls.set(String(body?.commit), prepare.polls);
      jobs.push({ job_id: "job-1", state: "failed" in prepare ? "failed" : "queued", ...("failed" in prepare ? { error: prepare.failed } : {}) });
      return json(response, { job_id: "job-1", state: "queued" }, 202);
        },
  };
  async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? "/", "http://localhost");
    let raw = "";
    for await (const chunk of request) raw += String(chunk);
    const body = raw ? JSON.parse(raw) as Record<string, unknown> : undefined;
    requests.push({ method: request.method ?? "GET", route: url.pathname, ...(request.headers.authorization ? { authorization: request.headers.authorization } : {}),
      ...(body ? { body } : {}), ...(typeof request.headers["idempotency-key"] === "string" ? { idempotency: request.headers["idempotency-key"] } : {}) });
    if (url.pathname === "/auth/cli/exchange") {
      const answer = options.codes?.get(String(body?.code));
      if (!answer) return error(response, 400, "INVALID_CODE");
      options.codes!.delete(String(body?.code));
      if ("code" in answer) return error(response, answer.status, answer.code);
      return json(response, { token: answer.token, expires_at: "2099-01-01T03:00:00Z", max_expires_at: "2099-01-02T00:00:00Z", idle_seconds: 10800, scope: { tags: [], exclude_public: false } });
    }
    const token = request.headers.authorization?.replace(/^Bearer /u, "");
    if (!token || !(options.tokens ?? ["test-token"]).includes(token)) return error(response, 401, "AUTHENTICATION_REQUIRED");
    if (url.pathname === "/v1/capabilities") return json(response, { Operations: options.operations
      ?? ["search", "read", "diff", "diff-metadata", "blob", "blobs", "scope-availability", "directories", "prepare-content"] });
    if (url.searchParams.get("repo") !== options.repository) return error(response, 404, "REPOSITORY_NOT_FOUND");
    const revision = String(body?.Revision ?? body?.commit ?? "");
    refsCursor = url.searchParams.get("after");
    const route = routes[url.pathname];
    if (route) return route(body ?? {}, revision, response);
    return error(response, 404, "NOT_FOUND");
  }
  const server = createServer((request, response) => { void handle(request, response).catch(failure => error(response, 500, String(failure))); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, requests, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}
