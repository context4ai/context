import { afterEach, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { initialRevisionKnowledge } from "./initialRevisionKnowledge.fixture.js";
import { completeApprovedRevision, prepareApprovedRevision } from "../project/approvedRevision.js";

const execute = promisify(execFile);
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
// A source file with several lines, so a revision can cite the same file elsewhere.
const sourceFiles = { "src/index.ts": "export const answer = 42;\nexport const unit = \"items\";\n" };
const sameFile = (section: string, sourceRef: string) => ({ section_id: section, source_ref: sourceRef, path: "src/index.ts",
  start_line: 1, end_line: 1, same_file: true, current_lines: [{ start_line: 2, end_line: 2 }] });

test("a revise preview marks a citation moved within the same file", async () => {
  const root = await initialRevisionKnowledge(roots, { sourceFiles });
  const prepared = await prepareApprovedRevision({ projectRoot: root, selector: "architecture/overview.md", instruction: "Cite the unit." });
  const section = prepared.request.target.sections[0]!;
  const preview = await completeApprovedRevision({ projectRoot: root, revision: prepared.revision, preview: true,
    sections: [{ section_id: section.id, references: [{ source_ref: section.references[0]!.source_ref, locator: { path: "src/index.ts", start_line: 2, end_line: 2 } }] }] }) as
    { removed_citations?: unknown[]; removed_citations_note?: string };
  expect(preview.removed_citations).toEqual([sameFile(section.id, section.references[0]!.source_ref)]);
  expect(preview.removed_citations_note).toContain("same_file");
});

test("the batch preview, its receipts and the completion summary carry same_file and current_lines", async () => {
  const root = await initialRevisionKnowledge(roots, { sourceFiles });
  const prepared = await prepareApprovedRevision({ projectRoot: root, selector: "architecture/overview.md", instruction: "Cite the unit.",
    pending_targets: [{ path: "architecture/usage.md", instruction: "Keep usage." }] });
  const cli = resolve(import.meta.dir, "../../dist/cli.js");
  const options = { cwd: root, env: { ...process.env, CONTEXT_RUNTIME_EVENTS_DISABLED: "1" }, maxBuffer: 8 * 1024 * 1024, timeout: 60000 };
  const batch = JSON.parse((await execute("node", [cli, "action", "prepare-current", "--managed", "--revision", prepared.revision], options)).stdout);
  const expected: unknown[] = [];
  for (const [index, task] of (batch.tasks as Array<{ task: string; task_input: string }>).entries()) {
    const request = JSON.parse(await readFile(join(root, task.task_input), "utf8"));
    const section = request.target.sections[0];
    if (index === 0) expected.push(sameFile(section.id, section.references[0].source_ref));
    await writeFile(join(root, batch.agent_directory, `${task.task}.edits.json`), JSON.stringify(index === 0
      ? { stage: "approved-revision", sections: [{ section_id: section.id, references: [{ source_ref: section.references[0].source_ref,
        locator: { path: "src/index.ts", start_line: 2, end_line: 2 } }] }] }
      : { stage: "approved-revision", markdown: request.target.markdown.replace("value 42.", "value 42. Use this constant.") }));
  }
  const manifest = join(root, batch.agent_directory, "submission.json");
  await writeFile(manifest, JSON.stringify(batch.submission));
  const args = [cli, "action", "complete-current", "--managed", "--revision", prepared.revision, "--input", manifest];
  const preview = JSON.parse((await execute("node", [...args, "--preview"], options)).stdout);
  expect(preview.pages[0].removed_citations).toEqual(expected);
  const summary = JSON.parse((await execute("node", args, options)).stdout);
  expect(summary).toMatchObject({ outcome: "accepted", committed_count: 2 });
  expect(summary.outcomes[0].removed_citations).toEqual(expected);
  expect(summary.removed_citations_note).toContain("same_file");
  // The full result keeps each page's receipt.
  const full = JSON.parse(await readFile(summary.result_file, "utf8"));
  expect(full.outcomes[0].removed_citations).toEqual(expected);
}, 120000);
