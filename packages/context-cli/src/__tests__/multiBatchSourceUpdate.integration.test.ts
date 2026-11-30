import { initialRevisionKnowledge } from "./initialRevisionKnowledge.fixture.js";
import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import { DOCUMENT_REVISION_SOURCE_REF } from "./projectDocumentRevisionV074.fixture.js";
import { completeCurrentIndexerAction } from "./knowledgeMapReview.fixture.js";
import { approveCandidates } from "./projectDocumentRevisionStages.fixture.js";
import { beginKnowledgeUpdate, readKnowledgeUpdate } from "../project/knowledgeUpdate.js";
import { completeApprovedRevision, prepareApprovedRevision, readApprovedRevision } from "../project/approvedRevision.js";
import { readCandidateRecords } from "../project/candidateLedger.js";
import { closeProjectWorkspace } from "../project/close.js";
import { buildProjectPackages } from "../project/packageBuilder.js";
import { collectProjectStatus } from "../project/status.js";
import { workspaceVersion } from "../project/workspaceChangelog.js";
import { recordFixtureVersionIfRequired } from "./workspaceVersionDelivery.fixture.js";
import { versionDeferred } from "../project/versionDeferral.js";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
const scope = { requirement_ref: "workspace-knowledge", source_ref: DOCUMENT_REVISION_SOURCE_REF, module_refs: ["module:app"] };

async function moveRegistration(root: string, value: number) {
  const source = join(root, "fixture-source");
  await writeFile(join(source, "src/index.ts"), `export const answer = ${value};\n`);
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qam", `answer ${value}`], { cwd: source });
  const registry = join(root, "sources/repo/index.yaml");
  const parsed = YAML.parse(await readFile(registry, "utf8"));
  parsed.sources[0].modules[0].git.ref = execFileSync("git", ["rev-parse", "HEAD"], { cwd: source, encoding: "utf8" }).trim();
  await writeFile(registry, YAML.stringify(parsed));
}

/** One batch: the update, one revised page, review and close; returns the next Route node. */
async function runBatch(root: string, value: number, moreBatches: boolean) {
  await moveRegistration(root, value);
  expect(await beginKnowledgeUpdate(root, { scopes: [scope], ...(moreBatches ? { more_batches: true } : {}) })).toMatchObject({ outcome: "update-prepared" });
  const status = await collectProjectStatus(root, { managed: true });
  await completeCurrentIndexerAction({ cwd: root, revision: status.workflow.current!.revision, managed: true,
    value: { stage: "source-update", decisions: [{ path: "architecture/overview.md", instruction: "Describe the new value." }, { path: "architecture/usage.md" }],
      scope_summary: "The value changed.", new_topics: [] } });
  const request = (await readApprovedRevision(root))!;
  await completeApprovedRevision({ projectRoot: root, revision: request.revision,
    markdown: request.target.markdown.replace(/value \d+\./u, `value ${value}.`),
    sections: [{ section_id: request.target.sections[0]!.id, references: [{ source_ref: DOCUMENT_REVISION_SOURCE_REF,
      locator: { path: "src/index.ts", quote: `export const answer = ${value};` } }] }] });
  await approveCandidates(root, await readCandidateRecords(root));
  await closeProjectWorkspace(root);
  return (await collectProjectStatus(root, { managed: true })).workflow.current?.node;
}

test("a refresh in several batches records the workspace version once, after the last batch", async () => {
  const root = await initialRevisionKnowledge(roots);
  const version = await workspaceVersion(root);
  // An earlier batch builds without a version record, and the next batch can start.
  expect(await runBatch(root, 43, true)).toBe("build-next");
  await buildProjectPackages(root);
  expect(await readApprovedRevision(root)).toBeUndefined();
  // The last batch asks for the one version record of the whole refresh.
  expect(await runBatch(root, 44, false)).toBe("record-workspace-version");
  expect(await workspaceVersion(root)).toBe(version);
});

/** A standalone revision of one page, through review and close; returns the next Route node. */
async function standaloneRevision(root: string, sentence: string) {
  const prepared = await prepareApprovedRevision({ projectRoot: root, selector: "architecture/usage.md", instruction: "Add a usage note." });
  await completeApprovedRevision({ projectRoot: root, revision: prepared.revision,
    markdown: prepared.request.target.markdown.replace("<!-- /context:section -->", `${sentence}\n<!-- /context:section -->`) });
  await approveCandidates(root, await readCandidateRecords(root));
  await closeProjectWorkspace(root);
  return (await collectProjectStatus(root, { managed: true })).workflow.current?.node;
}

test("a standalone revision between batches also leaves the version to the last batch", async () => {
  const root = await initialRevisionKnowledge(roots);
  const version = await workspaceVersion(root);
  expect(await runBatch(root, 43, true)).toBe("build-next");
  await buildProjectPackages(root);
  expect(await versionDeferred(root)).toBe(true);
  expect(await standaloneRevision(root, "A note between batches.")).toBe("build-next");
  await buildProjectPackages(root);
  expect(await runBatch(root, 44, false)).toBe("record-workspace-version");
  expect(await versionDeferred(root)).toBe(false);
  await recordFixtureVersionIfRequired(root);
  expect(await workspaceVersion(root)).not.toBe(version);
});

test("without a batched refresh a standalone revision records its version as before", async () => {
  const root = await initialRevisionKnowledge(roots);
  expect(await standaloneRevision(root, "A standalone note.")).toBe("record-workspace-version");
});

test("status shows the deferral, and an update that is skipped or fails leaves it as it was", async () => {
  const { formatProjectStatus } = await import("../project/statusRender.js");
  const { setVersionDeferral } = await import("../project/versionDeferral.js");
  const root = await initialRevisionKnowledge(roots);
  await setVersionDeferral(root, true);
  const status = await collectProjectStatus(root);
  expect(status.versionDeferred).toBe(true);
  expect(formatProjectStatus(status)).toContain("deferred to the last batch");
  // The summary JSON of `context status --format json` says so too.
  const { runProjectStatusCommand } = await import("../project/statusCommand.js");
  const written: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => { written.push(String(chunk)); return true; }) as typeof process.stdout.write;
  try { await runProjectStatusCommand({ cwd: root, format: "json", view: "summary" }); }
  finally { process.stdout.write = write; }
  expect(JSON.parse(written.join("")).version_deferred.message).toContain("more_batches");
  // A failing update (a scope outside the requirement) and a skipped one (remote mode
  // without a token) change nothing, in either direction.
  const failing = { scopes: [{ requirement_ref: "workspace-knowledge", source_ref: "repo:20260903/missing" }] };
  for (const deferred of [true, false]) {
    await setVersionDeferral(root, deferred);
    for (const more of [true, false]) {
      await expect(beginKnowledgeUpdate(root, { ...failing, ...(more ? { more_batches: true } : {}) })).rejects.toThrow();
      expect(await versionDeferred(root)).toBe(deferred);
      process.env.CONTEXT_SOURCE_MODE = "remote";
      try { expect(await beginKnowledgeUpdate(root, { scopes: [scope], ...(more ? { more_batches: true } : {}) })).toMatchObject({ outcome: "sources-skipped" }); }
      finally { delete process.env.CONTEXT_SOURCE_MODE; }
      expect(await versionDeferred(root)).toBe(deferred);
    }
  }
  await setVersionDeferral(root, false);
  expect((await collectProjectStatus(root)).versionDeferred).toBeUndefined();
});

test("a written update reports itself committed even when the deferral cannot be recorded", async () => {
  const { withSubmissionState } = await import("../project/submissionState.js");
  const { mkdir } = await import("node:fs/promises");
  const root = await initialRevisionKnowledge(roots);
  await moveRegistration(root, 43);
  // The deferral path is occupied by a directory, so recording the deferral fails.
  await mkdir(join(root, ".tmp/context-runtime/version-deferred.json/blocked"), { recursive: true });
  const error = await withSubmissionState(() => beginKnowledgeUpdate(root, { scopes: [scope], more_batches: true })).catch(value => value);
  expect(error).toMatchObject({ detail: { submission_state: "committed" } });
  expect(await readKnowledgeUpdate(root)).toBeDefined();
});
