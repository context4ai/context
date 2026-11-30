import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addRepoSource } from "../project/repoSources.js";
import { initContextProject } from "../project/workspace.js";
import { withCommandReadCache } from "../project/commandReadCache.js";
import { startFakeSourcegraph } from "./fakeSourcegraph.fixture.js";

const ENV = ["CONTEXT_SOURCE_MODE", "SOURCEGRAPH_URL", "SOURCEGRAPH_API_TOKEN"] as const;
const cleanups: Array<() => Promise<void>> = [];
beforeEach(() => { for (const name of ENV) delete process.env[name]; });
afterEach(async () => {
  for (const name of ENV) delete process.env[name];
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();

/** An upstream repository with a commit its checkout has not fetched yet, and an empty workspace. */
async function fixture() {
  const base = await mkdtemp(join(tmpdir(), "source-add-commit-"));
  cleanups.push(() => rm(base, { recursive: true, force: true }));
  const upstream = join(base, "upstream");
  git(base, "init", "-q", upstream);
  await writeFile(join(upstream, "README.md"), "one\n");
  git(upstream, "add", "-A"); git(upstream, "commit", "-qm", "one");
  const first = git(upstream, "rev-parse", "HEAD");
  git(base, "clone", "-q", upstream, join(base, "checkout"));
  await writeFile(join(upstream, "README.md"), "two\n");
  git(upstream, "commit", "-qam", "two");
  const second = git(upstream, "rev-parse", "HEAD");
  const { projectRoot } = await initContextProject({ cwd: base, projectDir: "workspace", dev: true });
  return { base, upstream, checkout: join(base, "checkout"), projectRoot, first, second };
}

test("a commit neither the checkout nor its origin has is rejected; one only origin has is fetched", async () => {
  const { checkout, projectRoot, second } = await fixture();
  const add = (ref: string) => addRepoSource({ projectRoot, namespace: "20260101", module: "widgets", local: checkout,
    remote: "https://code.example.com/acme/widgets.git", ref });
  await expect(add("1234567890123456789012345678901234567890")).rejects.toThrow("is not a commit of the local checkout or its origin");
  expect(await readFile(join(projectRoot, "sources/repo/index.yaml"), "utf8").catch(() => "")).not.toContain("widgets");
  const result = await add(second);
  expect(result.source.git.ref).toBe(second);
  expect(result).not.toHaveProperty("warning");
  git(checkout, "cat-file", "-e", `${second}^{commit}`);
});

function remoteMode(url: string | undefined) {
  process.env.CONTEXT_SOURCE_MODE = "remote";
  if (url) { process.env.SOURCEGRAPH_URL = url; process.env.SOURCEGRAPH_API_TOKEN = "test-token"; }
}
const registered = async (projectRoot: string) => readFile(join(projectRoot, "sources/repo/index.yaml"), "utf8").catch(() => "");

test("remote mode registers a commit Sourcegraph can read or a remote branch or tag points at, and refuses others", async () => {
  const { upstream, projectRoot, first, second } = await fixture();
  const unknown = "1234567890123456789012345678901234567890";
  const fake = await startFakeSourcegraph({ repo: upstream, repository: "acme/widgets", unobserved: new Set([second]),
    refs: [{ name: "v1", kind: "tag", commit: "0".repeat(40) }, { name: "old", kind: "branch", commit: "1".repeat(40) },
      { name: "feature", kind: "branch", commit: second }] });
  cleanups.push(fake.close);
  remoteMode(fake.url);
  const add = (module: string, ref: string, extra: { allowUnverifiedRef?: boolean } = {}) => withCommandReadCache(() =>
    addRepoSource({ projectRoot, namespace: "20260101", module, remote: "https://code.example.com/acme/widgets.git", ref, ...extra }));
  const readable = await add("readable", first);
  expect(readable).not.toHaveProperty("warning");
  expect(readable).not.toHaveProperty("info");
  expect(readable.status).toMatchObject({ access: "remote", agent_hints: [] });
  // Not readable yet, but the head of a branch on the remote (found on a later refs page).
  const head = await add("head", second);
  expect(head.info).toContain("is the head of refs/heads/feature");
  expect(head).not.toHaveProperty("warning");
  expect(JSON.stringify(head.status)).not.toMatch(/local path|recovery-plan|checkout-required/u);
  // Neither: refused, and the registry is unchanged.
  const before = await registered(projectRoot);
  const refused = await add("typo", unknown).catch((error: { message: string; detail?: Record<string, unknown> }) => error);
  expect(refused).toMatchObject({ detail: { reason_code: "source-ref-unverified" } });
  expect((refused as { message: string }).message).toContain(`Sourcegraph cannot confirm commit ${unknown}`);
  expect(String((refused as unknown as { detail: { next: string } }).detail.next)).toContain("--allow-unverified-ref");
  expect(JSON.stringify(refused)).not.toMatch(/recovery-plan|checkout/u);
  expect(await registered(projectRoot)).toBe(before);
  // Explicitly allowed: registered with a warning.
  const allowed = await add("older", unknown, { allowUnverifiedRef: true });
  expect(allowed.source.git.ref).toBe(unknown);
  expect(allowed.warning).toContain("registered as requested");
  // Remote mode never points to a local checkout, also in the registered source's status.
  expect(JSON.stringify(allowed)).not.toContain("restore the local checkout");
  expect(await registered(projectRoot)).toContain("older");
});

test("a tag head is accepted; a refs catalog still preparing is retried briefly, then the commit is refused", async () => {
  const { upstream, projectRoot, second } = await fixture();
  const tagged = await startFakeSourcegraph({ repo: upstream, repository: "acme/widgets", unobserved: new Set([second]),
    refs: [{ name: "v2", kind: "tag", commit: second }], refsPreparing: 1 });
  cleanups.push(tagged.close);
  remoteMode(tagged.url);
  const add = (module: string) => withCommandReadCache(() =>
    addRepoSource({ projectRoot, namespace: "20260101", module, remote: "https://code.example.com/acme/widgets.git", ref: second }));
  expect((await add("tagged")).info).toContain("refs/tags/v2");
  const preparing = await startFakeSourcegraph({ repo: upstream, repository: "acme/widgets", unobserved: new Set([second]),
    refs: [{ name: "v2", kind: "tag", commit: second }], refsPreparing: 10 });
  cleanups.push(preparing.close);
  remoteMode(preparing.url);
  await expect(add("preparing")).rejects.toThrow("REFS_CATALOG_PREPARING");
  expect(preparing.requests.filter(item => item.route === "/v1/repo/refs")).toHaveLength(3);
  expect(await registered(projectRoot)).not.toContain("preparing");
});

test("without a token remote mode refuses and reports the authorization step", async () => {
  const { projectRoot, first } = await fixture();
  remoteMode(undefined);
  const error = await withCommandReadCache(() => addRepoSource({ projectRoot, namespace: "20260101", module: "widgets",
    remote: "https://code.example.com/acme/widgets.git", ref: first })).catch((value: { detail?: Record<string, unknown> }) => value);
  expect(error).toMatchObject({ detail: { reason_code: "source-ref-unverified",
    source_authorization: { next_action: { mcp_tool: "authorize_cli" } }, next_action: { mcp_tool: "authorize_cli" } } });
  expect(await registered(projectRoot)).not.toContain("widgets");
});

test("auto mode accepts a readable commit, one the checkout has, or a branch head, and refuses others without checkout hints", async () => {
  const { upstream, checkout, projectRoot, first, second } = await fixture();
  const unknown = "1234567890123456789012345678901234567890";
  const fake = await startFakeSourcegraph({ repo: upstream, repository: "acme/widgets", unobserved: new Set([second]),
    refs: [{ name: "feature", kind: "branch", commit: second }] });
  cleanups.push(fake.close);
  remoteMode(fake.url);
  process.env.CONTEXT_SOURCE_MODE = "auto";
  const add = (module: string, ref: string, local?: string) => withCommandReadCache(() => addRepoSource({ projectRoot, namespace: "20260101",
    module, remote: "https://code.example.com/acme/widgets.git", ref, ...(local ? { local } : {}) }));
  expect(await add("readable", first)).not.toHaveProperty("warning");
  expect((await add("head", second)).info).toContain("refs/heads/feature");
  const before = await registered(projectRoot);
  const refused = await add("typo", unknown).catch((error: { message: string }) => error);
  expect((refused as { message: string }).message).toContain(`Sourcegraph cannot confirm commit ${unknown}`);
  expect(JSON.stringify(refused)).not.toMatch(/Using the local checkout|restore the local checkout|recovery-plan/u);
  expect(await registered(projectRoot)).toBe(before);
  // Sourcegraph cannot read it and no branch points at it, but the checkout has it.
  const offline = await startFakeSourcegraph({ repo: upstream, repository: "acme/widgets", unobserved: new Set([first]) });
  cleanups.push(offline.close);
  remoteMode(offline.url);
  process.env.CONTEXT_SOURCE_MODE = "auto";
  expect((await add("checkout", first, checkout)).source.git.ref).toBe(first);
});

test("the refs check treats a truncated or endless catalog as unverified and a rejected token as missing authorization", async () => {
  const { upstream, projectRoot, second } = await fixture();
  const add = (module: string) => withCommandReadCache(() => addRepoSource({ projectRoot, namespace: "20260101", module,
    remote: "https://code.example.com/acme/widgets.git", ref: second }));
  for (const [options, expected] of [[{ refsTruncated: true }, "lists only part"], [{ refsRepeatCursor: true }, "could not be listed to the end"]] as const) {
    const fake = await startFakeSourcegraph({ repo: upstream, repository: "acme/widgets", unobserved: new Set([second]), ...options });
    cleanups.push(fake.close);
    remoteMode(fake.url);
    await expect(add("truncated")).rejects.toThrow(expected);
  }
  const rejecting = await startFakeSourcegraph({ repo: upstream, repository: "acme/widgets", unobserved: new Set([second]), tokens: ["temp-1"],
    refsFailure: { status: 401, code: "AUTHENTICATION_REQUIRED" } });
  cleanups.push(rejecting.close);
  delete process.env.SOURCEGRAPH_URL; delete process.env.SOURCEGRAPH_API_TOKEN;
  const tokenPath = join(projectRoot, ".tmp/context-runtime/sourcegraph/token.json");
  await mkdir(join(tokenPath, ".."), { recursive: true });
  await writeFile(tokenPath, JSON.stringify({ host: rejecting.url, token: "temp-1" }));
  const error = await add("rejected").catch((value: { detail?: Record<string, unknown> }) => value);
  expect(error).toMatchObject({ detail: { source_authorization: { next_action: { mcp_tool: "authorize_cli" } } } });
  await expect(readFile(tokenPath, "utf8")).rejects.toThrow();
});
