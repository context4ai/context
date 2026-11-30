import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registeredArticleSourceReader, registeredRepoHistoryReader } from "../project/articleSourceReader.js";
import { withCommandReadCache } from "../project/commandReadCache.js";
import { uncitedRepositoryChanges } from "../project/uncitedRepositoryChanges.js";
import { applySourceModeOption, parseRepositoryRemote, recordedSourceAccess, recordedSourceAuthorization, repositoryAccess, sourceMode } from "../project/remoteSourceAccess.js";
import { authorizeSourcegraph } from "../project/sourcegraphAuthorization.js";
import { gitBlobId } from "../project/sourcegraphClient.js";
import { readSourceStatus } from "../project/statusReaders.js";
import { loadSourcesRegistry } from "@c4a/context";
import { startFakeSourcegraph, type FakeSourcegraphOptions } from "./fakeSourcegraph.fixture.js";

const SOURCE = "repo:20260101/widgets";
const ENV = ["CONTEXT_SOURCE_MODE", "SOURCEGRAPH_URL", "SOURCEGRAPH_API_TOKEN"] as const;
const saved = new Map<string, string | undefined>();
const cleanups: Array<() => Promise<void>> = [];
beforeEach(() => { for (const name of ENV) { saved.set(name, process.env[name]); delete process.env[name]; } });
afterEach(async () => {
  for (const name of ENV) { const value = saved.get(name); if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();
}

/** A repository with a `pkg/sub` source directory, two commits, and a workspace that
 * registers it through a checkout inside the workspace. */
async function fixture(options: { remote?: string; subpath?: string } = {}) {
  const base = await mkdtemp(join(tmpdir(), "remote-source-"));
  cleanups.push(() => rm(base, { recursive: true, force: true }));
  const repo = join(base, "repo");
  await mkdir(join(repo, "pkg/sub/dir"), { recursive: true });
  await mkdir(join(repo, "pkg/other"), { recursive: true });
  git(base, "init", "-q", repo);
  await writeFile(join(repo, "pkg/sub/a.md"), "# Alpha\r\nfirst line\nsecond line\n");
  await writeFile(join(repo, "pkg/sub/b.txt"), "bravo\n");
  await writeFile(join(repo, "pkg/sub/bin.dat"), Buffer.from([0xff, 0xfe, 0x00, 0x41]));
  await writeFile(join(repo, "pkg/sub/dir/c.md"), "charlie\n");
  await writeFile(join(repo, "pkg/other/x.md"), "outside\n");
  await symlink("a.md", join(repo, "pkg/sub/link.md"));
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "first");
  const from = git(repo, "rev-parse", "HEAD");
  await writeFile(join(repo, "pkg/sub/a.md"), "# Alpha\r\nfirst line changed\nsecond line\n");
  await rm(join(repo, "pkg/sub/b.txt"));
  await mkdir(join(repo, "pkg/sub/fresh/deep"), { recursive: true });
  await writeFile(join(repo, "pkg/sub/fresh/deep/n.md"), "new\n");
  await writeFile(join(repo, "pkg/sub/dir/d.md"), "delta\n");
  await writeFile(join(repo, "pkg/sub/top.md"), "top\n");
  await writeFile(join(repo, "pkg/other/y.md"), "outside too\n");
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "second");
  const to = git(repo, "rev-parse", "HEAD");
  const root = join(base, "workspace");
  await mkdir(join(root, "sources/repo"), { recursive: true });
  git(base, "clone", "-q", repo, join(root, "checkout"));
  const subpath = options.subpath ?? "pkg/sub";
  await writeFile(join(root, "sources/repo/index.yaml"), [
    "sources:", '  - name: "20260101"', "    modules:", "      - name: widgets",
    `        materializedAt: checkout/${subpath}`, `        subpath: ${subpath}`, "        git:",
    `          remote: ${options.remote ?? "git@code.example.com:acme/widgets.git"}`, `          ref: ${to}`, ""].join("\n"));
  return { base, repo, root, from, to };
}

async function server(repo: string, options: Partial<FakeSourcegraphOptions> = {}) {
  const fake = await startFakeSourcegraph({ repo, repository: "acme/widgets", groups: ["pkg/sub"], ...options });
  cleanups.push(fake.close);
  return fake;
}

function remoteMode(url: string, mode = "remote") {
  process.env.CONTEXT_SOURCE_MODE = mode;
  process.env.SOURCEGRAPH_URL = url;
  process.env.SOURCEGRAPH_API_TOKEN = "test-token";
}

const reasonOf = (promise: Promise<unknown>) => promise.then(() => "read", (error: { detail?: { reason_code?: string } }) => error.detail?.reason_code ?? "thrown");

test("Git remotes normalize to a host and repository name", () => {
  for (const remote of ["git@Code.Example.com:acme/widgets.git", "ssh://git@code.example.com:22/acme/widgets.git", "https://code.example.com/acme/widgets.git/",
    "https://code.example.com:8443/acme/widgets", "git://code.example.com/acme/widgets.git"]) {
    expect(parseRepositoryRemote(remote)).toEqual({ host: "code.example.com", name: "acme/widgets" });
  }
  expect(parseRepositoryRemote("/local/path/repo")).toBeUndefined();
  expect(parseRepositoryRemote("file:///tmp/repo.git")).toBeUndefined();
});

test("remote reads return the same bytes, digests and missing-file classes as the local checkout", async () => {
  const { repo, root, to } = await fixture();
  const fake = await server(repo);
  const paths = ["a.md", "dir/c.md", "link.md", "bin.dat", "missing.md", "dir", "../other/x.md", ""];
  const local = await withCommandReadCache(async () => {
    const read = await registeredArticleSourceReader(root);
    return Promise.all(paths.map(path => read(SOURCE, path, true).then(text => text, (error: { detail?: { reason_code?: string } }) => `error:${error.detail?.reason_code}`)));
  });
  expect(fake.requests).toHaveLength(0);
  await rm(join(root, "checkout"), { recursive: true, force: true });
  remoteMode(fake.url);
  const remote = await withCommandReadCache(async () => {
    const read = await registeredArticleSourceReader(root);
    return Promise.all(paths.map(path => read(SOURCE, path, true).then(text => text, (error: { detail?: { reason_code?: string } }) => `error:${error.detail?.reason_code}`)));
  });
  expect(remote).toEqual(local);
  expect(local).toEqual(["# Alpha\r\nfirst line changed\nsecond line\n", "charlie\n", "a.md", "error:source-not-text", "error:source-file-missing",
    "error:source-file-type", "error:source-path-outside-scope", "error:source-path-outside-scope"]);
  // Files are read in one batch per commit, and every byte matches Git's object id.
  expect(fake.requests.filter(item => item.route === "/v1/repo/blobs")).toHaveLength(1);
  const bytes = execFileSync("git", ["-C", repo, "cat-file", "blob", `${to}:pkg/sub/a.md`]);
  expect(gitBlobId(bytes)).toBe(git(repo, "rev-parse", `${to}:pkg/sub/a.md`));
});

test("history reads at the processed commit use Sourcegraph and degrade when it is not readable", async () => {
  const { repo, root, from } = await fixture();
  const fake = await server(repo);
  await rm(join(root, "checkout"), { recursive: true, force: true });
  remoteMode(fake.url);
  expect(await withCommandReadCache(async () => (await registeredRepoHistoryReader(root))(SOURCE, "b.txt", from))).toBe("bravo\n");
  const expired = await server(repo, { unobserved: new Set([from]) });
  remoteMode(expired.url);
  await expect(withCommandReadCache(async () => (await registeredRepoHistoryReader(root))(SOURCE, "b.txt", from))).rejects.toMatchObject({ detail: { reason_code: "source-read-failed" } });
});

test("every unreadable remote answer is a read failure, never a missing or changed citation", async () => {
  const { repo, root } = await fixture();
  const failures = new Map([["pkg/sub/a.md", { status: 503, code: "GIT_OBJECT_NOT_HYDRATED" }], ["pkg/sub/b.txt", { status: 413, code: "FILE_TOO_LARGE" }],
    ["pkg/sub/dir/c.md", { status: 409, code: "CONTENT_NOT_READY" }], ["pkg/sub/top.md", { status: 429, code: "RATE_LIMITED" }],
    ["pkg/sub/dir/d.md", { status: 500, code: "INTERNAL" }]]);
  for (const blobs of [true, false]) {
    const fake = await server(repo, { failures, corrupt: new Set(["pkg/sub/link.md"]),
      ...(blobs ? {} : { operations: ["diff-metadata", "blob", "scope-availability", "directories"] }) });
    remoteMode(fake.url);
    const reasons = await withCommandReadCache(async () => {
      const read = await registeredArticleSourceReader(root);
      return Promise.all(["a.md", "b.txt", "dir/c.md", "top.md", "dir/d.md", "link.md"].map(path => reasonOf(read(SOURCE, path, true))));
    });
    expect(reasons).toEqual(Array(6).fill("source-read-failed"));
    // FILE_TOO_LARGE is not retried.
    const tries = fake.requests.filter(item => item.route === "/v1/repo/blob" && (item.body as { Path?: string }).Path === "pkg/sub/b.txt");
    expect(tries.length).toBe(blobs ? 0 : 1);
  }
});

test("a batch over the byte budget rereads the remaining files in later batches", async () => {
  const { repo, root } = await fixture();
  const fake = await server(repo, { batchBudget: 40 });
  remoteMode(fake.url);
  const texts = await withCommandReadCache(async () => {
    const read = await registeredArticleSourceReader(root);
    return Promise.all(["a.md", "dir/c.md", "top.md", "dir/d.md"].map(path => read(SOURCE, path, true)));
  });
  expect(texts).toEqual(["# Alpha\r\nfirst line changed\nsecond line\n", "charlie\n", "top\n", "delta\n"]);
  expect(fake.requests.filter(item => item.route === "/v1/repo/blobs").length).toBeGreaterThan(1);
});

test("one hundred paths per batch", async () => {
  const { repo, root } = await fixture();
  const fake = await server(repo);
  remoteMode(fake.url);
  await withCommandReadCache(async () => {
    const read = await registeredArticleSourceReader(root);
    await Promise.all(Array.from({ length: 250 }, (_, index) => read(SOURCE, `none-${index}.md`).catch(() => undefined)));
  });
  expect(fake.requests.filter(item => item.route === "/v1/repo/blobs").map(item => (item.body as { Paths: string[] }).Paths.length)).toEqual([100, 100, 50]);
});

test("remote uncited changes, including new directories, equal the local comparison", async () => {
  const { repo, root, from, to } = await fixture();
  const request = [{ source_ref: SOURCE, from, to, cited: new Set(["a.md"]) }];
  const local = await withCommandReadCache(() => uncitedRepositoryChanges(root, request));
  expect(local[0]!.groups.find(group => group.directory === "fresh")).toMatchObject({ new_directory: true, added: 1 });
  const fake = await server(repo);
  await rm(join(root, "checkout"), { recursive: true, force: true });
  remoteMode(fake.url);
  expect(await withCommandReadCache(() => uncitedRepositoryChanges(root, request))).toEqual(local);
  // A diff too large for one request is split by subdirectory.
  const split = await server(repo, { diffTooLarge: new Set(["pkg/sub"]) });
  remoteMode(split.url);
  const parts = await withCommandReadCache(() => uncitedRepositoryChanges(root, request));
  expect(parts[0]!.groups.filter(group => group.directory !== ".")).toEqual(local[0]!.groups.filter(group => group.directory !== "."));
  expect(parts[0]!.note).toContain("too large");
  // A directory listing too large is split along the added files' directories.
  const limited = await server(repo, { directoryLimit: new Set(["pkg/sub"]) });
  remoteMode(limited.url);
  expect(await withCommandReadCache(() => uncitedRepositoryChanges(root, request))).toEqual(local);
  // Without a directory listing, changes are still grouped but no directory is marked new.
  const plain = await server(repo, { operations: ["diff-metadata", "blob", "blobs", "scope-availability"] });
  remoteMode(plain.url);
  const unmarked = await withCommandReadCache(() => uncitedRepositoryChanges(root, request));
  expect(unmarked[0]!.groups.some(group => group.new_directory)).toBe(false);
  expect(unmarked[0]!.note).toContain("not marked");
  // An expired processed commit leaves the changes unknown, not absent.
  const expired = await server(repo, { unobserved: new Set([from]) });
  remoteMode(expired.url);
  expect((await withCommandReadCache(() => uncitedRepositoryChanges(root, request)))[0]!.unavailable).toContain("Sourcegraph");
});

test("remote mode skips a repository Sourcegraph cannot serve and auto mode falls back to the checkout", async () => {
  const cases: Array<[string, Partial<FakeSourcegraphOptions>, { remote?: string }]> = [
    ["scope-not-covered", { groups: ["pkg/sub/dir"] }, {}],
    ["code-host-mismatch", { codeHost: "https://other.example.com" }, {}],
    ["repository-not-registered", { repository: "acme/other" }, {}],
    ["sourcegraph-unsupported", { operations: ["search", "read", "diff"] }, {}],
    ["revision-unavailable", {}, {}],
  ];
  for (const [reason, options] of cases) {
    const { repo, root, to } = await fixture();
    const fake = await server(repo, reason === "revision-unavailable" ? { unobserved: new Set([to]) } : options);
    remoteMode(fake.url);
    await withCommandReadCache(async () => {
      const read = await registeredArticleSourceReader(root);
      await expect(read(SOURCE, "a.md", true)).rejects.toMatchObject({ detail: { reason_code: "source-read-failed" } });
      expect(recordedSourceAccess()).toMatchObject([{ source_ref: SOURCE, access: "skipped", reason_code: reason }]);
    });
    if (reason === "repository-not-registered") {
      await withCommandReadCache(async () => {
        await (await registeredArticleSourceReader(root))(SOURCE, "a.md", true).catch(() => undefined);
        expect(recordedSourceAccess()[0]!.reason).toContain("use auto mode");
      });
    }
    remoteMode(fake.url, "auto");
    await withCommandReadCache(async () => {
      expect(await (await registeredArticleSourceReader(root))(SOURCE, "a.md", true)).toContain("changed");
      expect(recordedSourceAccess()).toMatchObject([{ source_ref: SOURCE, access: "local" }]);
      // Auto mode already falls back; the remote-only hint would be wrong there.
      expect(recordedSourceAccess()[0]!.reason ?? "").not.toContain("use auto mode");
    });
    if (reason === "repository-not-registered") {
      const registry = await loadSourcesRegistry({ rootDir: root });
      const access = await withCommandReadCache(() => repositoryAccess(root, SOURCE, registry.repos[0]!));
      expect(access).toMatchObject({ access: "local", reason_code: "repository-not-registered" });
      expect((access as { cause?: string }).cause).not.toContain("use auto mode");
    }
    // Status, verification and revisions report an unreadable commit; they never prepare it.
    expect(fake.requests.some(item => item.route.includes("prepare"))).toBe(false);
  }
  // A covering parent group is enough.
  const { repo, root } = await fixture();
  const fake = await server(repo, { groups: ["pkg"] });
  remoteMode(fake.url);
  expect(await withCommandReadCache(async () => (await registeredArticleSourceReader(root))(SOURCE, "dir/c.md"))).toBe("charlie\n");
});

test("local mode sends no request even when a site and token are configured", async () => {
  const { repo, root } = await fixture();
  const fake = await server(repo);
  process.env.SOURCEGRAPH_URL = fake.url;
  process.env.SOURCEGRAPH_API_TOKEN = "test-token";
  expect(sourceMode()).toBe("local");
  await withCommandReadCache(async () => { await (await registeredArticleSourceReader(root))(SOURCE, "a.md"); });
  await rm(join(root, "checkout"), { recursive: true, force: true });
  await expect(withCommandReadCache(async () => (await registeredArticleSourceReader(root))(SOURCE, "a.md"))).rejects.toMatchObject({
    detail: { next_action: { command: "context source recovery-plan --format json" } } });
  expect(fake.requests).toHaveLength(0);
  process.env.CONTEXT_SOURCE_MODE = "everywhere";
  expect(() => sourceMode()).toThrow("local, remote or auto");
  // --source-mode wins over the environment.
  applySourceModeOption("auto");
  expect(sourceMode()).toBe("auto");
  expect(() => applySourceModeOption("everywhere")).toThrow("--source-mode");
});

test("MCP authorization: one exchange per workspace, reuse, re-authorization after 401, token limit", async () => {
  const { repo, root } = await fixture();
  const codes = new Map<string, { token: string } | { status: number; code: string }>([["sgc_one", { token: "temp-1" }], ["sgc_two", { token: "temp-2" }],
    ["sgc_full", { status: 429, code: "TEMPORARY_TOKEN_LIMIT" }]]);
  const fake = await server(repo, { tokens: ["temp-1"], codes });
  process.env.CONTEXT_SOURCE_MODE = "remote";
  const registry = await loadSourcesRegistry({ rootDir: root });
  const decide = () => withCommandReadCache(() => repositoryAccess(root, SOURCE, registry.repos[0]!));
  // No token: the next step is the MCP tool, then the auth command.
  expect(await decide()).toMatchObject({ access: "skipped", reason_code: "sourcegraph-authorization-required",
    next_action: { mcp_tool: "authorize_cli", arguments: { client: "context" } } });
  expect(fake.requests).toHaveLength(0);
  const result = await authorizeSourcegraph(root, { code: "sgc_one", host: `${fake.url}/` });
  expect(JSON.stringify(result)).not.toContain("temp-1");
  const tokenPath = join(root, ".tmp/context-runtime/sourcegraph/token.json");
  expect((await stat(tokenPath)).mode & 0o777).toBe(0o600);
  expect(JSON.parse(await readFile(tokenPath, "utf8"))).toMatchObject({ host: fake.url, token: "temp-1", max_expires_at: "2099-01-02T00:00:00Z" });
  // Two later commands reuse the saved token without another exchange.
  for (let index = 0; index < 2; index++) expect(await decide()).toMatchObject({ access: "remote", site: fake.url });
  expect(fake.requests.filter(item => item.route === "/auth/cli/exchange")).toHaveLength(1);
  expect(fake.requests.filter(item => item.route !== "/auth/cli/exchange").every(item => item.authorization === "Bearer temp-1")).toBe(true);
  // A used code is refused and asks for a new one.
  await expect(authorizeSourcegraph(root, { code: "sgc_one", host: fake.url })).rejects.toMatchObject({ detail: { reason_code: "sourcegraph-code-invalid" } });
  // After a 401 the saved token is removed and authorization is asked again.
  const revoked = await server(repo, { tokens: [], codes });
  await writeFile(tokenPath, JSON.stringify({ host: revoked.url, token: "temp-1" }));
  expect(await decide()).toMatchObject({ access: "skipped", reason_code: "sourcegraph-authorization-required", next_action: { mcp_tool: "authorize_cli" } });
  await expect(stat(tokenPath)).rejects.toThrow();
  // A full temporary-token quota stops asking: remote skips, auto reads checkouts.
  await expect(authorizeSourcegraph(root, { code: "sgc_full", host: revoked.url })).rejects.toMatchObject({ detail: { reason_code: "sourcegraph-token-limit" } });
  expect(await decide()).toMatchObject({ access: "skipped", reason_code: "sourcegraph-token-limit" });
  process.env.CONTEXT_SOURCE_MODE = "auto";
  expect(await decide()).toMatchObject({ access: "local" });
  // Environment variables win over the saved token and need no authorization.
  process.env.CONTEXT_SOURCE_MODE = "remote";
  await authorizeSourcegraph(root, { code: "sgc_two", host: fake.url });
  process.env.SOURCEGRAPH_URL = fake.url;
  process.env.SOURCEGRAPH_API_TOKEN = "temp-1";
  expect(await decide()).toMatchObject({ access: "remote" });
  expect(fake.requests.at(-1)?.authorization).toBe("Bearer temp-1");
  await expect(authorizeSourcegraph(root, { code: "x", host: "http://example.com" })).rejects.toThrow("https");
  expect(await authorizeSourcegraph(root, { refused: "TEMPORARY_TOKEN_LIMIT" })).toMatchObject({ outcome: "token-limit-recorded" });
});

test("update preparation makes an unreadable registered commit readable, within a bound", async () => {
  const { repo, root, to } = await fixture();
  const registry = await loadSourcesRegistry({ rootDir: root });
  const fake = await server(repo, { unobserved: new Set([to]), prepare: { polls: 2 } });
  remoteMode(fake.url);
  const prepare = { intervalMs: 5, timeoutMs: 2000, report: () => undefined };
  expect(await withCommandReadCache(() => repositoryAccess(root, SOURCE, registry.repos[0]!, { prepare }))).toMatchObject({ access: "remote" });
  const request = fake.requests.find(item => item.route === "/api/admin/v1/repo/prepare")!;
  expect(request.body).toEqual({ kind: "content", commit: to, group: "pkg/sub" });
  expect(request.idempotency).toBeTruthy();
  for (const [answer, expected] of [[{ status: 429, code: "RATE_LIMITED", retryAfter: 30, detail: { scope: "user" } }, "RATE_LIMITED for this user, retry after 30 s"],
    [{ status: 409, code: "READER_PREPARE_FULL" }, "READER_PREPARE_FULL"], [{ status: 403, code: "REPOSITORY_MANAGEMENT_DENIED" }, "REPOSITORY_MANAGEMENT_DENIED"],
    [{ never: true }, "still preparing"]] as const) {
    const refused = await server(repo, { unobserved: new Set([to]), prepare: answer });
    remoteMode(refused.url);
    const access = await withCommandReadCache(() => repositoryAccess(root, SOURCE, registry.repos[0]!, { prepare: { ...prepare, timeoutMs: 30 } }));
    expect(access).toMatchObject({ access: "skipped", reason_code: "revision-unavailable" });
    expect((access as { reason: string }).reason).toContain(expected);
    expect(refused.requests.filter(item => item.route === "/api/admin/v1/repo/prepare")).toHaveLength(1);
  }
});

test("status marks a remotely readable source instead of asking for its checkout", async () => {
  const { repo, root, to } = await fixture();
  await rm(join(root, "checkout"), { recursive: true, force: true });
  const local = await readSourceStatus(root);
  expect(local.sourceStatuses[0]!.access).toBeUndefined();
  expect(local.sourceStatuses[0]!.agent_hints).toContain("repo-local-checkout-required");
  const fake = await server(repo);
  remoteMode(fake.url);
  const remote = await withCommandReadCache(() => readSourceStatus(root));
  expect(remote.sourceStatuses[0]).toMatchObject({ access: "remote", ready: false,
    remote_access: { site: fake.url, repository: "acme/widgets", commit: to } });
  expect(remote.sourceStatuses[0]!.agent_hints).toEqual([]);
  expect(remote.sourceStatuses[0]!.diagnostics.join(" ")).toContain("need no local checkout");
});

async function addCommit(repo: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(repo, path, ".."), { recursive: true });
    await writeFile(join(repo, path), content);
  }
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "more");
  return git(repo, "rev-parse", "HEAD");
}

test("a directory too large to list still exists, so only its new subdirectories are marked new", async () => {
  const { repo, root, to } = await fixture();
  const next = await addCommit(repo, { "pkg/sub/dir/new.ts": "a\n", "pkg/sub/dir/b/new.ts": "b\n" });
  git(join(root, "checkout"), "fetch", "-q", "origin");
  const request = [{ source_ref: SOURCE, from: to, to: next, cited: new Set<string>() }];
  const local = await withCommandReadCache(() => uncitedRepositoryChanges(root, request));
  expect(local[0]!.groups).toEqual([{ directory: "dir/b", added: 1, modified: 0, deleted: 0, new_directory: true },
    { directory: "dir", added: 1, modified: 0, deleted: 0 }]);
  const fake = await server(repo, { directoryLimit: new Set(["pkg/sub", "pkg/sub/dir"]) });
  remoteMode(fake.url);
  expect(await withCommandReadCache(() => uncitedRepositoryChanges(root, request))).toEqual(local);
});

test("a split diff reports the comparison as unknown when a subdirectory cannot be listed", async () => {
  const { repo, root, from, to } = await fixture();
  const request = [{ source_ref: SOURCE, from, to, cited: new Set<string>() }];
  const fake = await server(repo, { diffTooLarge: new Set(["pkg/sub"]), directoryErrors: new Map([["pkg/sub", { status: 503, code: "DEPENDENCY_UNAVAILABLE" }]]) });
  remoteMode(fake.url);
  const result = await withCommandReadCache(() => uncitedRepositoryChanges(root, request));
  expect(result[0]!.unavailable).toContain("DEPENDENCY_UNAVAILABLE");
  expect(result[0]!.groups).toEqual([]);
});

test("files over the batch budget stay batched while batches make progress", async () => {
  const { repo, root } = await fixture();
  const files: Record<string, string> = {};
  for (let index = 0; index < 100; index++) files[`pkg/sub/many/f${String(index).padStart(3, "0")}.md`] = `${"x".repeat(99)}\n`;
  const next = await addCommit(repo, files);
  const registry = join(root, "sources/repo/index.yaml");
  await writeFile(registry, (await readFile(registry, "utf8")).replace(/ref: [a-f0-9]+/u, `ref: ${next}`));
  // About 40 files fit in one batch, so 100 files need at least three.
  const fake = await server(repo, { batchBudget: 4000 });
  remoteMode(fake.url);
  const texts = await withCommandReadCache(async () => {
    const read = await registeredArticleSourceReader(root);
    return Promise.all(Object.keys(files).map(path => read(SOURCE, path.slice("pkg/sub/".length))));
  });
  expect(texts.every(text => text.length === 100)).toBe(true);
  const batches = fake.requests.filter(item => item.route === "/v1/repo/blobs").length;
  expect(batches).toBeGreaterThanOrEqual(3);
  expect(batches).toBeLessThanOrEqual(4);
  expect(fake.requests.filter(item => item.route === "/v1/repo/blob")).toHaveLength(0);
  // A single file over the budget is read alone.
  const tight = await server(repo, { batchBudget: 10 });
  remoteMode(tight.url);
  expect(await withCommandReadCache(async () => (await registeredArticleSourceReader(root))(SOURCE, "many/f000.md"))).toHaveLength(100);
  expect(tight.requests.filter(item => item.route === "/v1/repo/blob")).toHaveLength(1);
});

test("raw answers with trailing bytes or another commit are read failures", async () => {
  const { repo, root, from } = await fixture();
  for (const [options, blobs] of [[{ trailing: true }, true], [{ otherCommit: from }, true], [{ otherCommit: from }, false]] as const) {
    const fake = await server(repo, { ...options, ...(blobs ? {} : { operations: ["diff-metadata", "blob", "scope-availability"] }) });
    remoteMode(fake.url);
    expect(await withCommandReadCache(async () => reasonOf((await registeredArticleSourceReader(root))(SOURCE, "a.md")))).toBe("source-read-failed");
  }
});

test("only the API root is accepted as an authorization host", async () => {
  const { root } = await fixture();
  for (const host of ["https://user:pass@example.com", "https://example.com/?x=1", "https://example.com/#top"]) {
    await expect(authorizeSourcegraph(root, { code: "sgc_x", host })).rejects.toThrow("without credentials");
  }
});

test("auto mode asks for authorization once instead of falling back to checkouts", async () => {
  const { repo, root } = await fixture();
  await rm(join(root, "checkout"), { recursive: true, force: true });
  process.env.CONTEXT_SOURCE_MODE = "auto";
  const registry = await loadSourcesRegistry({ rootDir: root });
  await withCommandReadCache(async () => {
    expect(await repositoryAccess(root, SOURCE, registry.repos[0]!)).toMatchObject({ access: "skipped", reason_code: "sourcegraph-authorization-required" });
    expect(recordedSourceAccess()[0]).not.toHaveProperty("next_action");
    expect(recordedSourceAuthorization()).toMatchObject({ next_action: { mcp_tool: "authorize_cli" } });
  });
  const status = await withCommandReadCache(() => readSourceStatus(root));
  expect(status.sourceStatuses[0]).toMatchObject({ access: "skipped", access_reason_code: "sourcegraph-authorization-required", agent_hints: [] });
  expect(JSON.stringify(status.sourceStatuses[0])).not.toContain("recovery-plan");
  // A refused authorization falls back to the checkout.
  await authorizeSourcegraph(root, { refused: "TEMPORARY_TOKEN_LIMIT" });
  expect(await withCommandReadCache(() => repositoryAccess(root, SOURCE, registry.repos[0]!))).toMatchObject({ access: "local" });
  // So does a site that cannot serve the repository.
  const fake = await server(repo, { operations: ["search"] });
  remoteMode(fake.url, "auto");
  expect(await withCommandReadCache(() => repositoryAccess(root, SOURCE, registry.repos[0]!))).toMatchObject({ access: "local" });
});

test("a later call that may prepare decides again unless the commit is already readable", async () => {
  const { repo, root, to } = await fixture();
  const registry = await loadSourcesRegistry({ rootDir: root });
  const fake = await server(repo, { unobserved: new Set([to]), prepare: { polls: 1 } });
  remoteMode(fake.url);
  const prepare = { intervalMs: 5, timeoutMs: 2000, report: () => undefined };
  await withCommandReadCache(async () => {
    expect(await repositoryAccess(root, SOURCE, registry.repos[0]!)).toMatchObject({ access: "skipped", reason_code: "revision-unavailable" });
    expect(await repositoryAccess(root, SOURCE, registry.repos[0]!, { prepare })).toMatchObject({ access: "remote" });
    const decisions = fake.requests.filter(item => item.route === "/v1/repo/scope-availability").length;
    expect(await repositoryAccess(root, SOURCE, registry.repos[0]!, { prepare })).toMatchObject({ access: "remote" });
    expect(fake.requests.filter(item => item.route === "/v1/repo/scope-availability").length).toBe(decisions);
  });
});

test("preparation stops early when its job fails or the token is rejected", async () => {
  const { repo, root, to } = await fixture();
  const registry = await loadSourcesRegistry({ rootDir: root });
  const prepare = { intervalMs: 5, timeoutMs: 60_000, report: () => undefined };
  const failed = await server(repo, { unobserved: new Set([to]), prepare: { failed: "fetch failed" } });
  remoteMode(failed.url);
  const started = Date.now();
  const access = await withCommandReadCache(() => repositoryAccess(root, SOURCE, registry.repos[0]!, { prepare }));
  expect(access).toMatchObject({ access: "skipped", reason_code: "revision-unavailable" });
  expect((access as { reason: string }).reason).toContain("job job-1 failed: fetch failed");
  expect(Date.now() - started).toBeLessThan(5000);
  // A rejected temporary token is cleared and authorization is asked again.
  const rejected = await server(repo, { unobserved: new Set([to]), tokens: ["temp-1"], prepare: { status: 401, code: "AUTHENTICATION_REQUIRED" } });
  delete process.env.SOURCEGRAPH_URL; delete process.env.SOURCEGRAPH_API_TOKEN;
  const tokenPath = join(root, ".tmp/context-runtime/sourcegraph/token.json");
  await mkdir(join(tokenPath, ".."), { recursive: true });
  await writeFile(tokenPath, JSON.stringify({ host: rejected.url, token: "temp-1" }));
  expect(await withCommandReadCache(() => repositoryAccess(root, SOURCE, registry.repos[0]!, { prepare })))
    .toMatchObject({ access: "skipped", reason_code: "sourcegraph-authorization-required" });
  await expect(stat(tokenPath)).rejects.toThrow();
});
