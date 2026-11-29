import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

test("remote mode asks Sourcegraph about the commit and gives no checkout advice", async () => {
  const { upstream, projectRoot, first, second } = await fixture();
  const fake = await startFakeSourcegraph({ repo: upstream, repository: "acme/widgets", unobserved: new Set([second]) });
  cleanups.push(fake.close);
  process.env.CONTEXT_SOURCE_MODE = "remote";
  process.env.SOURCEGRAPH_URL = fake.url;
  process.env.SOURCEGRAPH_API_TOKEN = "test-token";
  const add = (module: string, ref: string, remote = "https://code.example.com/acme/widgets.git") => withCommandReadCache(() =>
    addRepoSource({ projectRoot, namespace: "20260101", module, remote, ref }));
  const readable = await add("readable", first);
  expect(readable).not.toHaveProperty("warning");
  expect(readable.status).toMatchObject({ access: "remote", agent_hints: [] });
  // A commit Sourcegraph has not observed may be unprepared or may not exist: a warning, not a rejection.
  const unseen = await add("unseen", second);
  expect(unseen.source.git.ref).toBe(second);
  expect(unseen.warning).toContain("has not been observed or prepared yet, or it does not exist");
  expect(unseen.status.agent_hints).toEqual([]);
  expect(JSON.stringify(unseen.status)).not.toMatch(/local path|recovery-plan|checkout-required/u);
  const unregistered = await add("unregistered", first, "https://code.example.com/acme/other.git");
  expect(unregistered.warning).toContain("not registered");
  expect(unregistered.status.diagnostics).toEqual([expect.stringContaining("not read in remote mode")]);
});
