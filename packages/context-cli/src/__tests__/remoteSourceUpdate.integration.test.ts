import { initialRevisionKnowledge } from "./initialRevisionKnowledge.fixture.js";
import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import { DOCUMENT_REVISION_SOURCE_REF } from "./projectDocumentRevisionV074.fixture.js";
import { completeCurrentIndexerAction } from "./knowledgeMapReview.fixture.js";
import { beginKnowledgeUpdate, readKnowledgeUpdate } from "../project/knowledgeUpdate.js";
import { collectProjectStatus } from "../project/status.js";
import { verifyProjectWorkspace } from "../project/verify.js";
import { withCommandReadCache } from "../project/commandReadCache.js";
import { startFakeSourcegraph } from "./fakeSourcegraph.fixture.js";
import { authorizeSourcegraph } from "../project/sourcegraphAuthorization.js";

const roots: string[] = [];
const closers: Array<() => Promise<void>> = [];
const ENV = ["CONTEXT_SOURCE_MODE", "SOURCEGRAPH_URL", "SOURCEGRAPH_API_TOKEN"] as const;
afterEach(async () => {
  for (const name of ENV) delete process.env[name];
  for (const close of closers.splice(0)) await close();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
const scope = { requirement_ref: "workspace-knowledge", source_ref: DOCUMENT_REVISION_SOURCE_REF, module_refs: ["module:app"] };

/** Settled knowledge, then a new registered commit that changes the cited line and adds a directory. */
async function movedWorkspace() {
  const root = await initialRevisionKnowledge(roots);
  const registry = join(root, "sources/repo/index.yaml");
  const parsed = YAML.parse(await readFile(registry, "utf8"));
  parsed.sources[0].modules[0].git.remote = "https://code.example.com/acme/revision-fixture.git";
  await writeFile(registry, YAML.stringify(parsed));
  await beginKnowledgeUpdate(root, { scopes: [scope] });
  const update = (await readKnowledgeUpdate(root))!;
  const status = await collectProjectStatus(root, { managed: true });
  await completeCurrentIndexerAction({ cwd: root, revision: status.workflow.current!.revision, managed: true,
    value: { stage: "source-update", decisions: update.candidates.map(({ path }) => ({ path })), scope_summary: "Current.", new_topics: [] } });
  const source = join(root, "fixture-source");
  await writeFile(join(source, "src/index.ts"), "export const answer = 43;\n");
  await mkdir(join(source, "src/feature/deep"), { recursive: true });
  await writeFile(join(source, "src/feature/deep/new.ts"), "export const feature = true;\n");
  execFileSync("git", ["add", "-A"], { cwd: source });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "next"], { cwd: source });
  parsed.sources[0].modules[0].git.ref = execFileSync("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" }).trim();
  await writeFile(registry, YAML.stringify(parsed));
  return { root, source };
}

test("an update without a checkout prepares exactly what the local checkout prepares", async () => {
  const { root, source } = await movedWorkspace();
  const remote = `${root}-remote`;
  roots.push(remote);
  await cp(root, remote, { recursive: true, verbatimSymlinks: true });
  await rm(join(remote, "sources/repo/20260903/revision-fixture"), { force: true });
  await rm(join(remote, "fixture-source"), { recursive: true, force: true });

  const local = await withCommandReadCache(() => beginKnowledgeUpdate(root, { scopes: [scope] }));
  expect(local).toMatchObject({ outcome: "update-prepared" });
  const localUpdate = (await readKnowledgeUpdate(root))!;
  expect(localUpdate.changed_references?.length).toBeGreaterThan(0);
  expect(localUpdate.uncited_changes?.[0]?.groups).toContainEqual(expect.objectContaining({ directory: "src/feature", new_directory: true }));

  const fake = await startFakeSourcegraph({ repo: source, repository: "acme/revision-fixture" });
  closers.push(fake.close);
  process.env.CONTEXT_SOURCE_MODE = "remote";
  process.env.SOURCEGRAPH_URL = fake.url;
  process.env.SOURCEGRAPH_API_TOKEN = "test-token";
  const result = await withCommandReadCache(() => beginKnowledgeUpdate(remote, { scopes: [scope] }));
  expect(result).toMatchObject({ outcome: "update-prepared",
    source_access: [{ source_ref: DOCUMENT_REVISION_SOURCE_REF, access: "remote", site: fake.url, repository: "acme/revision-fixture" }] });
  expect(JSON.stringify(result)).not.toContain("test-token");
  expect(await readKnowledgeUpdate(remote)).toEqual(localUpdate);

  // Verification reads the same citations remotely.
  delete process.env.CONTEXT_SOURCE_MODE;
  const localVerify = await withCommandReadCache(() => verifyProjectWorkspace(root));
  process.env.CONTEXT_SOURCE_MODE = "remote";
  const remoteVerify = await withCommandReadCache(() => verifyProjectWorkspace(remote));
  expect(remoteVerify.issues).toEqual(localVerify.issues);
  expect(remoteVerify.sourceAccess).toMatchObject([{ access: "remote" }]);
  // Without a token every citation is unchecked, never changed.
  process.env.SOURCEGRAPH_API_TOKEN = "wrong";
  const unchecked = await withCommandReadCache(() => verifyProjectWorkspace(remote));
  expect(unchecked.issues.filter(issue => issue.code.startsWith("approved-source-region"))).toEqual([]);
  expect(unchecked.issues.some(issue => issue.code === "source-read-failed")).toBe(true);
});

test("remote and auto modes leave out a repository waiting for authorization and report the step once", async () => {
  const { root } = await movedWorkspace();
  for (const mode of ["remote", "auto"]) {
    process.env.CONTEXT_SOURCE_MODE = mode;
    const result = await withCommandReadCache(() => beginKnowledgeUpdate(root, { scopes: [scope] }));
    expect(result).toMatchObject({ outcome: "sources-skipped",
      skipped_sources: [{ source_ref: DOCUMENT_REVISION_SOURCE_REF, reason_code: "sourcegraph-authorization-required" }],
      source_authorization: { next_action: { mcp_tool: "authorize_cli" } },
      next_action: { mcp_tool: "authorize_cli", command: "context source sourcegraph-auth --code <code> --host <host> --format json" } });
    // The step appears once, at top level.
    expect(JSON.stringify(result).split("authorize_cli\"").length - 1).toBe(2);
    expect(JSON.stringify((result as unknown as { skipped_sources: unknown[] }).skipped_sources)).not.toContain("next_action");
    expect(JSON.stringify(result)).not.toContain("recovery-plan");
    expect(await readKnowledgeUpdate(root)).toBeUndefined();
  }
  // After a refused authorization, auto reads the checkout.
  await authorizeSourcegraph(root, { refused: "TEMPORARY_TOKEN_LIMIT" });
  expect(await withCommandReadCache(() => beginKnowledgeUpdate(root, { scopes: [scope] }))).toMatchObject({ outcome: "update-prepared",
    source_access: [{ source_ref: DOCUMENT_REVISION_SOURCE_REF, access: "local" }] });
});

test("a pending update prepares an unreadable registered commit on Sourcegraph, then reads it", async () => {
  const { root, source } = await movedWorkspace();
  await rm(join(root, "sources/repo/20260903/revision-fixture"), { force: true });
  const registered = execFileSync("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" }).trim();
  const fake = await startFakeSourcegraph({ repo: source, repository: "acme/revision-fixture", unobserved: new Set([registered]), prepare: { polls: 1 } });
  closers.push(fake.close);
  process.env.CONTEXT_SOURCE_MODE = "remote";
  process.env.SOURCEGRAPH_URL = fake.url;
  process.env.SOURCEGRAPH_API_TOKEN = "test-token";
  // An explicit update only reports the unreadable commit.
  expect(await withCommandReadCache(() => beginKnowledgeUpdate(root, { scopes: [scope] }))).toMatchObject({ outcome: "sources-skipped",
    skipped_sources: [{ reason_code: "revision-unavailable" }] });
  expect(fake.requests.some(item => item.route.includes("prepare"))).toBe(false);
  expect(await withCommandReadCache(() => beginKnowledgeUpdate(root, undefined, { pending: true }))).toMatchObject({ outcome: "update-prepared",
    source_access: [{ access: "remote", commit: registered }] });
  expect(fake.requests.filter(item => item.route.includes("prepare"))).toHaveLength(1);
  expect((await readKnowledgeUpdate(root))!.changed_references?.length).toBeGreaterThan(0);
});

/** Settled knowledge citing one repository, plus a second registration of it that a requirement also targets. */
async function twoRegistrations() {
  const root = await initialRevisionKnowledge(roots);
  const source = join(root, "fixture-source");
  const registry = join(root, "sources/repo/index.yaml");
  const parsed = YAML.parse(await readFile(registry, "utf8"));
  const cited = parsed.sources[0].modules[0];
  parsed.sources[0].modules.push({ ...cited, name: "other", materializedAt: "sources/repo/20260903/other",
    git: { ...cited.git, remote: "https://code.example.com/acme/other.git" } });
  await writeFile(registry, YAML.stringify(parsed));
  execFileSync("ln", ["-s", source, join(root, "sources/repo/20260903/other")]);
  const requirementsPath = join(root, "src/indexers.yaml");
  const requirements = YAML.parse(await readFile(requirementsPath, "utf8"));
  for (const key of ["target_scope", "evidence_source_scope"]) requirements.requirements[0][key].targets.push({ source_ref: "repo:20260903/other" });
  await writeFile(requirementsPath, YAML.stringify(requirements));
  const remote = `${root}-remote`;
  roots.push(remote);
  await cp(root, remote, { recursive: true, verbatimSymlinks: true });
  // Sourcegraph serves the second registration only; the cited repository is not registered there.
  const fake = await startFakeSourcegraph({ repo: source, repository: "acme/other" });
  closers.push(fake.close);
  return { root, remote, fake, other: { requirement_ref: "workspace-knowledge", source_ref: "repo:20260903/other" } };
}

function useRemote(url: string) {
  process.env.CONTEXT_SOURCE_MODE = "remote";
  process.env.SOURCEGRAPH_URL = url;
  process.env.SOURCEGRAPH_API_TOKEN = "test-token";
}

test("a cited source outside the update that remote mode cannot read is skipped, not offered for scope expansion", async () => {
  const { root, remote, fake, other } = await twoRegistrations();
  expect(await withCommandReadCache(() => beginKnowledgeUpdate(root, { scopes: [other] }))).toMatchObject({ outcome: "update-prepared" });
  const local = (await readKnowledgeUpdate(root))!;
  expect(local.outside_scope).toBeUndefined();
  useRemote(fake.url);
  const result = await withCommandReadCache(() => beginKnowledgeUpdate(remote, { scopes: [other] }));
  expect(result).toMatchObject({ outcome: "update-prepared",
    skipped_sources: [{ source_ref: DOCUMENT_REVISION_SOURCE_REF, reason_code: "repository-not-registered" }] });
  // The skip says how to read the repository after all.
  expect((result as unknown as { skipped_sources: Array<{ reason: string }> }).skipped_sources[0]!.reason)
    .toContain("use auto mode (CONTEXT_SOURCE_MODE=auto), or register the repository on Sourcegraph");
  const update = (await readKnowledgeUpdate(remote))!;
  expect(update.outside_scope).toBeUndefined();
  expect(update.expand_scope).toBeUndefined();
  expect(update.revision).toBe(local.revision);
});

test("an in-scope source remote mode skips is not offered for scope expansion either", async () => {
  const { root, remote, fake, other } = await twoRegistrations();
  // The local equivalent of skipping it: the update without that scope.
  await withCommandReadCache(() => beginKnowledgeUpdate(root, { scopes: [other] }));
  const local = (await readKnowledgeUpdate(root))!;
  useRemote(fake.url);
  const result = await withCommandReadCache(() => beginKnowledgeUpdate(remote, { scopes: [other, scope] }));
  expect(result).toMatchObject({ outcome: "update-prepared",
    skipped_sources: [{ source_ref: DOCUMENT_REVISION_SOURCE_REF, reason_code: "repository-not-registered" }] });
  expect((result as unknown as { skipped_sources: unknown[] }).skipped_sources).toHaveLength(1);
  const update = (await readKnowledgeUpdate(remote))!;
  expect(update.outside_scope).toBeUndefined();
  expect(update.expand_scope).toBeUndefined();
  expect(update.revision).toBe(local.revision);
});
