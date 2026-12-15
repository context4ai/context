import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateApprovedStructure } from "../project/verifyApprovedStructure.js";
import type { ProjectVerifyIssue } from "../project/verifyTypes.js";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

test("a fragment mismatch names the IDs that differ and the supported way to change fragments", async () => {
  const root = await mkdtemp(join(tmpdir(), "structure-mismatch-")); roots.push(root);
  await mkdir(join(root, "knowledge/sop"), { recursive: true });
  await writeFile(join(root, "knowledge/sop/sites.md"), "---\ntitle: Sites\n---\n# Sites\n\n" +
    '<!-- context:section id="build" -->\nBuild.\n<!-- /context:section -->\n\n' +
    '<!-- context:section id="llm-docs" -->\nLLM docs.\n<!-- /context:section -->\n');
  const issues: ProjectVerifyIssue[] = [];
  await validateApprovedStructure({ projectRoot: root, issues, structureOverride: {
    schema_version: "context.approved-structure.v1", input_hash: "stale",
    articles: [{ article_id: "a1", path: "sop/sites.md", collection: "sop", visibility: "public",
      sections: [{ id: "build", references: [] }, { id: "deploy", references: [] }] }],
  } });
  const mismatch = issues.find(issue => issue.code === "approved-structure-section-mismatch");
  expect(mismatch?.message).toBe("Markdown and structure fragment IDs must match (deploy only in structure; llm-docs only in Markdown). " +
    "Add or remove fragments through context revise with full Markdown instead of editing approved files.");
});
