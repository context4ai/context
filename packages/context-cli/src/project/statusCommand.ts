import { ErrorCategory } from "../lib/cliFeedback.js";
import { ContextError } from "../lib/errors.js";
import { ExitCode } from "../types/exitCode.js";
import type { ResourceReadReceiptSet } from "@c4a/agent-graph";
import { collectProjectStatus } from "./status.js";
import { versionDeferred } from "./versionDeferral.js";
import { SOURCEGRAPH_AUTHORIZATION_ACTION } from "./sourcegraphAuthorization.js";
import { AUTHORIZATION_REQUIRED } from "./remoteSourceAccess.js";
import { formatProjectStatus } from "./statusRender.js";
import { repoContentLinksNeedRepair } from "./repoContentLinks.js";
import type { ProjectStatus } from "./statusTypes.js";
import {
  assertContextStatusWorkspaceAllowed,
  findContextProjectRoot,
} from "./workspace.js";
import { workflowStatusCommand } from "./workflow/workflowExecutionContext.js";
import type { ContextWorkflowAuthority } from "./workflow/workflowTypes.js";
import { workflowRouteOutput } from "./workflow/workflowRouteOutput.js";

const waitsForAuthorization = (source: ProjectStatus["sources"][number]) =>
  source.access_reason_code === AUTHORIZATION_REQUIRED;

async function projectStatusSummary(status: ProjectStatus, projectRoot: string): Promise<Record<string, unknown>> {
  const { observeKnowledgeMaintenance } = await import("./knowledgeMaintenance.js");
  const maintenance = await observeKnowledgeMaintenance(projectRoot);
  const complete = status.workflow.status === "complete";
  const requestedSourceKeys = [
    ...status.sources.filter((source) => !source.ready && source.access !== "remote" && !waitsForAuthorization(source)).map((source) => `repo:${source.name}`),
    ...status.documentSources
      .filter((source) => !source.snapshotReady)
      .map((source) => `${source.type}:${source.name}`),
  ].sort();
  const requestedCollections = status.pendingReview?.collections ?? [];
  const completedSourceKeys = [
    ...status.sources.map((source) => `repo:${source.name}`),
    ...status.documentSources.map((source) =>
      `${source.type}:${source.name}`
    ),
  ].sort();
  const completedCollections = [...status.approvedCollections].sort();
  // Proposals for pages kept as written are decided outside the Route; remind.
  const { readOriginalRevisionProposals } = await import("./originalRevisions.js");
  const originalRevisions = await readOriginalRevisionProposals(projectRoot).then(
    revisions => ({ proposed: revisions.length }),
    (error: unknown) => ({ problem: error instanceof Error ? error.message : String(error) }));
  const { inspectSdkAlignment } = await import("./sdkAlignment.js");
  const sdkAlignment = await inspectSdkAlignment(projectRoot);
  // The shared serializer either returns the intact Route inline or points to
  // it on disk. Summary fields never become a partial executable contract.
  return {
    ...(status.sourceUpdate ? { source_update: { ...status.sourceUpdate,
      ...(status.sourceUpdate.state === "unknown" ? { next_action: { command: "context update --schema --format json" } } : {}) } } : {}),
    ...(status.documentSources.some(source => source.missing_resources) ? { missing_resources: status.documentSources
      .filter(source => source.missing_resources).map(source => ({ source_ref: `${source.type}:${source.name}`, ...source.missing_resources })) } : {}),
    // Remote source modes say how each repository is read, so a served source is not cloned.
    ...(status.sources.some(source => source.access) ? { source_access: status.sources.filter(source => source.access).map(source => ({
      source_ref: `repo:${source.name}`, access: source.access, ...source.remote_access,
      ...(source.access_reason ? { reason: source.access_reason } : {}),
      ...(source.access_reason_code ? { reason_code: source.access_reason_code } : {}) })) } : {}),
    ...(status.sources.some(waitsForAuthorization) ? { source_authorization: { reason: status.sources.find(waitsForAuthorization)!.access_reason,
      next_action: SOURCEGRAPH_AUTHORIZATION_ACTION } } : {}),
    // A batched refresh leaves the version to its last batch; say so while it waits.
    ...(await versionDeferred(projectRoot) ? { version_deferred: { message: "A refresh is running in batches (more_batches): revisions until its last batch leave the workspace version to that batch. "
      + "An update without more_batches, or context version record, ends the deferral." } } : {}),
    workflow: { status: status.workflow.status, revision: status.workflow.revision },
    next_route: await workflowRouteOutput(projectRoot, status.workflow.current),
    ...(maintenance.state.active || maintenance.state.pending.length ? { maintenance: {
      active: maintenance.state.active ? { id: maintenance.state.active.input.id, operation: maintenance.state.active.input.operation, targets: maintenance.state.active.targets } : null,
      pending: maintenance.state.pending.map(item => ({ id: item.input.id, operation: item.input.operation, timing: item.input.timing, targets: item.targets })),
      waiting_for: maintenance.reason,
    } } : {}),
    ...("problem" in originalRevisions || originalRevisions.proposed > 0 ? { original_revisions: { ...originalRevisions,
      next_action: { command: "context review original-revisions --format json",
        message: "Revisions proposed for pages kept as written await a decision; apply it to the article, record it in the changelog, then resolve the proposal. Fully managed and routine runs keep the revisions locally." } } } : {}),
    ...(sdkAlignment ? { version_alignment: sdkAlignment } : {}),
    ...(status.executionMode !== undefined
      ? { executionMode: status.executionMode }
      : {}),
    ...(complete
      ? {
          completedScope: {
            sourceKeys: completedSourceKeys,
            collections: completedCollections,
            approvedPages: status.approvedPages,
            packages: status.packages.map((item) => item.name).sort(),
          },
        }
      : {
          currentTarget: {
            sourceKeys: requestedSourceKeys,
            collections: requestedCollections,
            ...(status.pendingReview !== undefined
              ? { pendingReview: status.pendingReview }
              : {}),
          },
        }),
    progress: {
      pendingCapturePhases: status.pendingCapturePhases.length,
      ...(status.deferredCaptureSources?.length ? { deferredCaptureSources: status.deferredCaptureSources } : {}),
      indexerRegistry: status.indexerRegistry.state,
      indexerCandidateCompile: status.indexerCandidateCompile.state,
    },
    delivery_status: {
      verification: status.evidenceStatus,
      approved_pages: status.approvedPages,
      awaiting_review: status.draftCandidates,
      current_node: status.workflow.current?.node ?? null,
      packages: status.packages.map(item => ({ name: item.name, state: item.state })),
      meaning: status.evidenceStatus === "not-checked"
        ? "Progress only: workspace verification and delivery freshness were not checked. Delivery actions validate their inputs; context verify performs an explicit audit."
        : "Approved pages may not yet be built. Package freshness describes dist; task completion describes the current stage only.",
    },
    counts_scope: "Workspace inventory, not this request’s additions or article workload. Captured documents, approved articles, pending investigation and source-read failures are different measures; source ready counts alone do not explain failure causes.",
    counts: {
      sources: status.sourceSummary,
      draftCandidates: status.draftCandidates,
      approvedPages: status.approvedPages,
      distFiles: status.distFiles,
      packageCount: status.packageCount,
      verifyErrors: status.verifyErrors,
      verifyWarnings: status.verifyWarnings,
      projectionRefreshIssues: status.projectionRefreshIssues,
    },
    diagnostics: status.workflow.diagnostics,
    ...(status.repoContent?.length ? { repo_content: {
      entries: status.repoContent,
      ...(repoContentLinksNeedRepair(status.repoContent)
        ? { repair_command: "context source ensure repo-content --format json" } : {}),
    } } : {}),
  };
}

export async function runProjectStatusCommand(input: {
  cwd: string;
  format?: "table" | "json";
  view?: "full" | "summary";
  managed?: boolean;
  authorities?: readonly ContextWorkflowAuthority[];
  resourceReceipts?: ResourceReadReceiptSet;
  resourceReceiptsReference?: string;
  onSuccess?: (status: ProjectStatus) => void;
}): Promise<boolean> {
  assertContextStatusWorkspaceAllowed(input.cwd);
  const found = findContextProjectRoot(input.cwd);
  if (!found) return false;
  const status = await collectProjectStatus(found.projectRoot, {
    managed: input.managed === true,
    ...(input.authorities === undefined
      ? {}
      : { authorities: input.authorities }),
    ...(input.resourceReceipts === undefined
      ? {}
      : { resourceReceipts: input.resourceReceipts }),
    ...(input.resourceReceiptsReference === undefined
      ? {}
      : { resourceReceiptsReference: input.resourceReceiptsReference }),
  });
  if (input.format === "json") {
    const { next, state, routing, ...detail } = status;
    process.stdout.write(`${JSON.stringify(
      input.view === "summary"
        ? await projectStatusSummary(status, found.projectRoot)
        : { next, state, routing, ...detail },
      null,
      2,
    )}\n`);
  } else {
    process.stdout.write(formatProjectStatus(status, { full: input.view === "full" }));
  }
  input.onSuccess?.(status);
  return true;
}

export async function assertProjectWorkflowRevision(input: {
  cwd: string;
  expectedRevision: string;
  managed: boolean;
  authorities?: readonly ContextWorkflowAuthority[];
}): Promise<void> {
  assertProjectWorkflowRevisionValue(input.expectedRevision);
  const found = findContextProjectRoot(input.cwd);
  if (!found) {
    throw new ContextError(
      ExitCode.WorkspaceStateError,
      "workflow revision validation requires a context project workspace",
      { category: ErrorCategory.WorkspaceNotFound },
    );
  }
  const status = await collectProjectStatus(found.projectRoot, {
    managed: input.managed,
    ...(input.authorities === undefined
      ? {}
      : { authorities: input.authorities }),
  });
  assertObservedProjectWorkflowRevision({
    status,
    expectedRevision: input.expectedRevision,
    managed: input.managed,
    authorities: input.authorities ?? [],
  });
}

export function assertObservedProjectWorkflowRevision(input: {
  status: ProjectStatus;
  expectedRevision: string;
  managed: boolean;
  authorities: readonly ContextWorkflowAuthority[];
}): void {
  assertProjectWorkflowRevisionValue(input.expectedRevision);
  if (input.status.workflow.revision === input.expectedRevision) return;
  const recoveryCommand = workflowStatusCommand({
    managed: input.managed,
    authorities: input.authorities,
  });
  throw new ContextError(
    ExitCode.WorkspaceStateError,
    `The Context workspace changed after this command was selected. Re-run \`${recoveryCommand}\` and use the new route.`,
    {
      category: ErrorCategory.WorkflowRevisionStale,
      expected_revision: input.expectedRevision,
      current_revision: input.status.workflow.revision,
      current_state: input.status.workflow.current?.reason_code ??
        input.status.workflow.status,
      next_action: {
        kind: "refresh_workflow_route",
        command: recoveryCommand,
        message: "Refresh the current route in the same execution mode and use only the newly returned command.",
      },
    },
  );
}

export function assertProjectWorkflowRevisionValue(expectedRevision: string): void {
  if (/^sha256:[a-f0-9]{64}$/.test(expectedRevision)) return;
  throw new ContextError(
    ExitCode.UserError,
    `workflow revision is invalid: ${expectedRevision}`,
    { category: ErrorCategory.UserInputInvalid },
  );
}
