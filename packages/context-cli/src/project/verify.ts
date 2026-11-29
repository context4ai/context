import { validateArticleStructureEntries } from "@c4a/context";
import { existsSync } from "node:fs";
import { approvedKnowledgeDependencyWarnings } from "./approvedKnowledgeDependencyWarnings.js";
import { readApprovedMarkdownFiles } from "./approvedFileRead.js";
import { join } from "node:path";
import { ErrorCategory, formatFeedback } from "../lib/cliFeedback.js";
import { ContextError } from "../lib/errors.js";
import { ExitCode } from "../types/exitCode.js";
import { CANDIDATE_LEDGER_FILE, readCandidateRecords, type CandidateRecord } from "./candidateLedger.js";
import { validateApprovedStructure } from "./verifyApprovedStructure.js";
import { parseFrontmatterLoose, validateApprovedMarkdown } from "./verifyFrontmatter.js";
import type { ProjectVerifyIssue, ProjectVerifyResult } from "./verifyTypes.js";
import { findContextProjectRoot } from "./workspace.js";
import { knowledgeAssetReferences, unprojectedSourceAssetLinks } from "./knowledgeAssets.js";
import { recordedSourceAccess, recordedSourceAuthorization, sourceMode } from "./remoteSourceAccess.js";

/** Remote source modes report how each cited repository was read and any pending authorization. */
function verifySourceAccess(): Pick<ProjectVerifyResult, "sourceAccess" | "sourceAuthorization"> {
  if (sourceMode() === "local") return {};
  const sourceAccess = recordedSourceAccess(), sourceAuthorization = recordedSourceAuthorization();
  return { ...(sourceAccess.length ? { sourceAccess } : {}), ...(sourceAuthorization ? { sourceAuthorization } : {}) };
}
import {
  groupProjectVerifyIssues,
  pagedProjectVerifyIssues,
} from "./verifyDiagnostics.js";
import {
  hydrateApprovedKnowledgeMarkdown,
  readApprovedKnowledgeMetadataIndex,
} from "./approvedKnowledgeMetadata.js";

export type { ProjectVerifyIssue, ProjectVerifyResult } from "./verifyTypes.js";

function evidenceStatusForIssues(issues: readonly ProjectVerifyIssue[]): ProjectVerifyResult["evidenceStatus"] {
  if (issues.some((issue) => issue.severity === "error")) return "fail";
  return issues.some((issue) => issue.severity === "warning") ? "pass-with-unverifiable-evidence" : "pass";
}

async function readCandidateDecisionState(input: {
  projectRoot: string;
  issues: ProjectVerifyIssue[];
}): Promise<{
  candidatesByViewRef: Map<string, CandidateRecord>;
  rejectedDecisions: Map<string, string>;
}> {
  const rejectedDecisions = new Map<string, string>();
  const candidateIds = new Set<string>();
  const candidatesByViewRef = new Map<string, CandidateRecord>();
  try {
    for (const record of await readCandidateRecords(input.projectRoot)) {
      if (candidateIds.has(record.candidate_id)) {
        input.issues.push({ severity: "error", code: "candidate-id-duplicate", path: CANDIDATE_LEDGER_FILE, message: `duplicate candidate_id: ${record.candidate_id}` });
      }
      candidateIds.add(record.candidate_id);
      const existingView = candidatesByViewRef.get(record.article_id);
      if (existingView !== undefined) {
        input.issues.push({
          severity: "error",
          code: "candidate-view-ref-duplicate",
          path: CANDIDATE_LEDGER_FILE,
          message: `multiple Candidates target the same view_ref: ${record.article_id}`,
        });
      }
      candidatesByViewRef.set(record.article_id, record);
      if (record.status === "rejected") rejectedDecisions.set(record.candidate_id, record.fingerprint);
    }
  } catch (error) {
    input.issues.push({
      severity: "error",
      code: "candidate-ledger-invalid",
      path: CANDIDATE_LEDGER_FILE,
      message: error instanceof Error ? error.message : String(error),
    });
  }
  return { candidatesByViewRef, rejectedDecisions };
}

export async function verifyProjectWorkspace(
  projectRoot: string,
  options: {
    approvedStructureOverride?: Record<string, unknown>;
    checkSourceRegions?: boolean;
  } = {},
): Promise<ProjectVerifyResult> {
  const issues: ProjectVerifyIssue[] = [];
  const approvedMetadata = await readApprovedKnowledgeMetadataIndex(
    projectRoot,
    options.approvedStructureOverride,
  );

  const { candidatesByViewRef, rejectedDecisions } = await readCandidateDecisionState({
    projectRoot,
    issues,
  });

  const articlesByPath = new Map(validateArticleStructureEntries(approvedMetadata.structure?.articles ?? []).map(article => [article.path, article]));
  for (const file of await readApprovedMarkdownFiles(projectRoot)) {
    const rawContent = file.content;
    const content = hydrateApprovedKnowledgeMarkdown({
      content: rawContent,
      relPath: file.relPath,
      metadata: approvedMetadata,
    });
    const frontmatter = parseFrontmatterLoose(content);
    const article = articlesByPath.get(file.relPath);
    const viewRef = article?.article_id;
    const sourceKeys = [...new Set(article?.sections.flatMap(section => section.references.map(reference => reference.source_ref)) ?? [])];
    const unprojectedResourceLinks = unprojectedSourceAssetLinks(content);
    if (unprojectedResourceLinks.length > 0) {
      issues.push({
        severity: "error",
        code: "approved-resource-source-path-unprojected",
        path: file.relPath,
        ...(unprojectedResourceLinks[0]?.line === undefined ? {} : { line: unprojectedResourceLinks[0].line }),
        ...(viewRef === undefined ? {} : { view_ref: viewRef }),
        ...(sourceKeys.length === 0 ? {} : { source_keys: sourceKeys }),
        message: `approved Markdown contains ${unprojectedResourceLinks.length} source-snapshot resource link(s) that were not projected into knowledge/assets`,
      });
    }
    for (const assetPath of knowledgeAssetReferences({
      pageRelPath: `knowledge/${file.relPath}`,
      content,
    })) {
      if (!existsSync(join(projectRoot, assetPath))) {
        issues.push({
          severity: "error",
          code: "approved-resource-missing",
          path: file.relPath,
          message: `approved Markdown references a missing resource: ${assetPath}`,
        });
      }
    }
    if (viewRef !== undefined && viewRef.length > 0) {
      const pending = candidatesByViewRef.get(viewRef);
      const isResolvedRejection = pending?.status === "rejected" &&
        rejectedDecisions.get(pending.candidate_id) === pending.fingerprint;
      const approvedFingerprint = typeof frontmatter.candidate_fingerprint === "string"
        ? frontmatter.candidate_fingerprint
        : undefined;
      if (
        pending !== undefined &&
        approvedFingerprint !== undefined &&
        rejectedDecisions.get(pending.candidate_id) === approvedFingerprint
      ) {
        issues.push({
          severity: "error",
          code: "approved-decision-conflict",
          path: file.relPath,
          message: `approved page has the same fingerprint as a rejected decision: ${pending.candidate_id}`,
        });
      }
      if (pending !== undefined && pending.status !== "draft" && !isResolvedRejection) {
        issues.push({
          severity: "error",
          code: "candidate-decision-conflict",
          path: file.relPath,
          message: `approved page has an unresolved Candidate state: ${pending.candidate_id}`,
        });
      }
    }
    const pageIssues: ProjectVerifyIssue[] = [];
    await validateApprovedMarkdown({
      relPath: file.relPath,
      content: rawContent,
      issues: pageIssues,
    });
    issues.push(...pageIssues);
  }

  await validateApprovedStructure({
    projectRoot,
    issues,
    ...(options.approvedStructureOverride !== undefined ? { structureOverride: options.approvedStructureOverride } : {}),
  });
  if (options.checkSourceRegions !== false) {
    issues.push(...await approvedKnowledgeDependencyWarnings(projectRoot, options.approvedStructureOverride));
  }

  return {
    ok: issues.every((issue) => issue.severity !== "error"),
    evidenceStatus: evidenceStatusForIssues(issues),
    issues,
    ...verifySourceAccess(),
  };
}

function formatProjectVerifyResult(
  result: ProjectVerifyResult,
  format: "table" | "json",
  compact = false,
): string {
  const errors = result.issues.filter((issue) => issue.severity === "error").length;
  const warnings = result.issues.length - errors;
  if (format === "json") {
    const groups = compact ? groupProjectVerifyIssues(result.issues) : undefined;
    return `${JSON.stringify(compact
      ? {
          protocol: "context.verify.summary.v1",
          ok: result.ok,
          evidence_status: result.evidenceStatus,
          summary: {
            errors,
            warnings,
            groups: groups?.length ?? 0,
          },
          groups,
          diagnostics: {
            command: "context verify --view diagnostics --page-size 25 --format json",
          },
          ...(result.sourceAccess ? { source_access: result.sourceAccess } : {}),
          ...(result.sourceAuthorization ? { source_authorization: result.sourceAuthorization } : {}),
        }
      : { ok: result.ok, evidence_status: result.evidenceStatus, summary: { errors, warnings }, issues: result.issues,
        ...(result.sourceAccess ? { source_access: result.sourceAccess } : {}),
        ...(result.sourceAuthorization ? { source_authorization: result.sourceAuthorization } : {}) }, null, 2)}\n`;
  }
  const accessLines = (result.sourceAccess ?? []).map(item => `[source] ${item.source_ref}: ${item.access}`
    + `${item.site ? ` (${item.site}, ${item.repository} at ${item.commit})` : ""}${item.reason ? `: ${item.reason}` : ""}`);
  if (result.issues.length === 0) {
    return formatFeedback({
      symbol: "✓",
      action: "verified",
      subject: "context project",
      headline: `no issues (evidence_status=${result.evidenceStatus})`,
      ...(accessLines.length ? { body: accessLines } : {}),
    });
  }
  return formatFeedback({
    symbol: errors > 0 ? "✗" : "⚠",
    action: "verified",
    subject: "context project",
    headline: `${result.issues.length} issue(s) (${errors} error, ${warnings} warning, evidence_status=${result.evidenceStatus})`,
    body: [...accessLines, ...result.issues.map((issue) =>
      `[${issue.severity}] ${issue.code}${issue.path ? ` path=${issue.path}` : ""}${issue.line ? ` line=${issue.line}` : ""}: ${issue.message}`
    )],
  });
}

export async function runProjectVerifyCommand(input: {
  cwd: string;
  format?: "table" | "json";
  compact?: boolean;
  view?: "diagnostics";
  pageToken?: string;
  pageSize?: string;
}): Promise<boolean> {
  const found = findContextProjectRoot(input.cwd);
  if (found === null) return false;
  const result = await verifyProjectWorkspace(found.projectRoot);
  if (input.view === "diagnostics") {
    process.stdout.write(`${JSON.stringify(pagedProjectVerifyIssues({
      issues: result.issues,
      ...(input.pageToken === undefined ? {} : { pageToken: input.pageToken }),
      ...(input.pageSize === undefined ? {} : { pageSize: input.pageSize }),
    }), null, 2)}\n`);
    return true;
  }
  process.stdout.write(formatProjectVerifyResult(
    result,
    input.format ?? "table",
    input.compact === true,
  ));
  if (!result.ok) {
    throw new ContextError(ExitCode.WorkspaceStateError, "context project verify failed", {
      category: ErrorCategory.SchemaInvalid,
      errors: result.issues.filter((issue) => issue.severity === "error").length,
    });
  }
  return true;
}
