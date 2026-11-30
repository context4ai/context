import { attachDocumentAcquisitionWarnings } from "./documentCaptureAvailability.js";
import { productionRequirementsAreCurrent } from "./productionPlanning.js";
import { readTaskPreparation } from "./taskResumption.js";
import { inspectRepoContentLinks } from "./repoContentLinks.js";
import { readApprovedRevision } from "./approvedRevision.js";
import { versionDeferred } from "./versionDeferral.js";
import { readKnowledgeUpdate } from "./knowledgeUpdate.js";
import { observeApprovedRevisionBatch } from "./approvedRevisionBatch.js";
import { readRevisionDelivery } from "./revisionDelivery.js";
import { assertPreparationComplete } from "./workspacePreparation.js";
import { inspectSiteTranslations } from "./siteTranslation.js";
import { join } from "node:path";
import type { ResourceReadReceiptSet } from "@c4a/agent-graph";
import { KNOWLEDGE_COLLECTIONS } from "@c4a/context";
import {
  countFiles,
  loadStatusPhases,
  readCloseStatus,
  readDraftCandidateStatus,
  readPackageFreshnessStatus,
  readSourceStatus,
  readVerifyStatus,
} from "./statusReaders.js";
import { evidenceStatusForStatus, evidenceWarningState } from "./statusEvidence.js";
import { isApprovedKnowledgeMarkdownPath } from "./knowledgeFileClassification.js";
import { inspectPackageTemplateReviews } from "./packageTemplateReview.js";
import type { DocumentSourceStatus, ProjectStatus } from "./statusTypes.js";
import {
  evaluateContextWorkflow,
  projectContextWorkflowStatus,
} from "./workflow/workflowProvider.js";
import { contextWorkflowAuthorities } from "./workflow/workflowFacts.js";
import { withContentAddressedWorkflowResources } from "./workflow/workflowResourceFreshness.js";
import type {
  ContextResolvedWorkflowRoute,
  ContextWorkflowAuthority,
  ContextWorkflowObservation,
} from "./workflow/workflowTypes.js";
import { verifyErrorsAreCloseRepairable } from "./workflow/verifyFacts.js";
import { projectWorkflowRoute } from "./workflow/workflowStatusProjection.js";
import { compactProjectVerifyDiagnostics } from "./verifyDiagnostics.js";
import {
  measureContextDebugOperation,
  recordAgentGraphEvaluation,
  recordContextDebugPerformance,
} from "./debugTrace.js";
import { observeContextRuntimeEventDelivery } from "../runtimeEvents.js";
import { inspectWorkspaceVersion, readWorkspaceChangelog } from "./workspaceChangelog.js";
import {
  pendingDocumentCaptureCommands,
} from "./statusRouting.js";
import { projectCurrentIndexerWorkflowRoute } from "./indexerCurrentWorkflowRoute.js";
import { readProductionStage } from "./productionStageStore.js";
import { capturedRequirementTargets, documentSourceMatches, productionCaptureDocuments } from "./productionCaptureScope.js";
import { inspectProductionRequirements } from "./productionRequirements.js";
import { productionPlanningRequest } from "./productionPlanning.js";
import { dispatchProductionStage, productionCapabilitiesSchema } from "./productionStage.js";
import { readCandidateRecords, type CandidateRecord } from "./candidateLedger.js";

export {
  pendingDocumentCaptureCommands,
} from "./statusRouting.js";

export type {
  DocumentSourceStatus,
  EvidenceStatus,
  EvidenceWarningState,
  HumanGateKind,
  ProjectRouting,
  ProjectRoutingCommand,
  ProjectStatus,
} from "./statusTypes.js";

export interface ProjectStatusSnapshot {
  status: ProjectStatus;
  observation: ContextWorkflowObservation;
  authorities: ContextWorkflowAuthority[];
}

type CollectProjectStatusOptions = {
  managed?: boolean;
  authorities?: readonly ContextWorkflowAuthority[];
  resourceReceipts?: ResourceReadReceiptSet;
  resourceReceiptsReference?: string;
};

async function recordWorkflowEvaluation(
  projectRoot: string,
  workflow: ProjectStatus["workflow"],
): Promise<void> {
  const current = workflow.current;
  await recordAgentGraphEvaluation({
    projectRoot,
    revision: workflow.revision,
    status: workflow.status,
    ...(current === undefined
      ? {}
      : {
          route: {
            id: current.id,
            node: current.node,
            reasonCode: current.reason_code,
            availability: current.availability,
            ...(current.commands[0] === undefined
              ? {}
              : { command: current.commands[0].command }),
          },
        }),
    alternatives: workflow.alternatives.map((route) => ({
      id: route.id,
      node: route.node,
      reasonCode: route.reason_code,
      availability: route.availability,
    })),
  });
}

async function collectProjectStatusSnapshotInternal(
  projectRoot: string,
  options: CollectProjectStatusOptions = {},
): Promise<ProjectStatusSnapshot> {
  await assertPreparationComplete(projectRoot);
  const authorities = contextWorkflowAuthorities({
    managed: options.managed === true,
    ...(options.authorities === undefined ? {} : { authorities: options.authorities }),
  });
  const sourceStatus = await readSourceStatus(projectRoot);
  const { sources, sourceStatuses, documentSources } = sourceStatus;
  const phaseStatus = await loadStatusPhases(projectRoot);
  const { phases, packages } = phaseStatus;
  await attachDocumentAcquisitionWarnings(projectRoot, phases, documentSources);
  const readyRepoSources = sourceStatuses.filter((source) => source.ready).length;
  const capturedDocumentSources = documentSources.filter((source) => source.snapshotReady).length;
  const readySources = readyRepoSources + capturedDocumentSources;
  const draftStatus = await readDraftCandidateStatus(projectRoot);
  const production = await readProductionStage(projectRoot);
  const localRevision = await readApprovedRevision(projectRoot);
  const localUpdate = localRevision ? undefined : await readKnowledgeUpdate(projectRoot);
  const taskPreparation = localRevision || localUpdate ? undefined : await readTaskPreparation(projectRoot);
  const { readTaskRollback } = await import("./taskRollback.js");
  const localRollback = await readTaskRollback(projectRoot);
  const { readMaintenance } = await import("./maintenanceStorage.js");
  const maintenanceState = await readMaintenance(projectRoot);
  const maintenance = maintenanceState.active;
  // A cleared task has no delivery action. Do not re-audit all delivered files
  // just to tell the caller to start a new task. Explicit Verify and every
  // delivery command continue to inspect their actual inputs.
  const authoring = production && !production.delivery &&
    (dispatchProductionStage(production, productionCapabilitiesSchema.parse({})).state !== "ended" ||
      (draftStatus.count > 0 && draftStatus.diagnostics.length === 0));
  // After delivery, a navigation-only edit (task adjust knowledge_map) is
  // output-only work: record a version and build, without a new task.
  const navigationOnly = !maintenance && !localRevision && !localUpdate && !localRollback && taskPreparation === "cleared" &&
    !production && phaseStatus.projectEntryValid && await navigationOnlyChange(projectRoot, phaseStatus.packages);
  const deferDeliveryChecks = !maintenance && !localRevision && !localUpdate && !localRollback && !navigationOnly &&
    ((taskPreparation === "cleared" && !production) || !!authoring);
  const collectionsWithPages = new Set<string>();
  const approvedPages = await countFiles(
    join(projectRoot, "knowledge"),
    (rel) => {
      if (!isApprovedKnowledgeMarkdownPath(rel) || rel.startsWith("assets/")) return false;
      collectionsWithPages.add(rel.split("/")[0]!);
      return true;
    },
  );
  const approvedCollections = KNOWLEDGE_COLLECTIONS.filter((collection) => collectionsWithPages.has(collection));
  const closeStatus = deferDeliveryChecks ? { state: "not-checked" as const, diagnostics: [] } : await readCloseStatus(projectRoot);
  const distFiles = await countFiles(join(projectRoot, "dist"), () => true);
  const verifyStatus = !deferDeliveryChecks && draftStatus.diagnostics.length === 0
    ? await readVerifyStatus(projectRoot)
    : { issues: [], diagnostics: [] };
  // A page revision owns only its declared evidence, not every registered
  // document. Preserve global inventory counts while routing its capture gates
  // and submission revision through the same bounded source set.
  // Production likewise routes capture through its own request's documents;
  // another request's documents still waiting for capture are deferred.
  const productionCapture = !localRevision && production ? productionCaptureDocuments(production, documentSources) : undefined;
  const revisionDocuments = localRevision
    ? documentSources.filter(source => localRevision.target.source_refs.some(ref => documentSourceMatches(source, ref)))
    : productionCapture?.documents ?? documentSources;
  const pendingCapture = pendingDocumentCaptureCommands({
    phases,
    documentSources: revisionDocuments,
  });
  const packageFreshnessStatus = phaseStatus.projectEntryValid && !deferDeliveryChecks
    ? await readPackageFreshnessStatus(projectRoot, packages)
    : { packages: [], diagnostics: [] };
  const packageFreshness = packageFreshnessStatus.packages;
  const packageTemplateReviews = phaseStatus.projectEntryValid && !deferDeliveryChecks
    ? await inspectPackageTemplateReviews(projectRoot, packages)
    : [];
  const rawVerifyErrors = verifyStatus.issues.filter((issue) => issue.severity === "error").length;
  const projectionRefreshIssues = closeStatus.state === "stale" &&
      verifyErrorsAreCloseRepairable(verifyStatus.issues)
    ? rawVerifyErrors
    : 0;
  const verifyErrors = rawVerifyErrors - projectionRefreshIssues;
  const verifyWarnings = verifyStatus.issues.filter((issue) => issue.severity === "warning").length;
  const evidenceStatus = deferDeliveryChecks || verifyStatus.diagnostics.length > 0 ? "not-checked" as const : evidenceStatusForStatus({ verifyErrors, verifyWarnings });
  const evidenceWarnings = evidenceWarningState(verifyStatus.issues);
  const runtimeEvents = observeContextRuntimeEventDelivery(projectRoot);
  // There is only one production protocol. Missing current state never
  // falls back to a Provider registry or a retired production ledger.
  const indexerRegistry: ContextWorkflowObservation["indexerRegistry"] = { state: "missing", sourceRefs: [] };
  const indexerCandidateCompile: {
    state: "missing" | "current" | "stale" | "invalid";
    candidates: CandidateRecord[];
    rollback_pending?: boolean;
    revision_pending?: boolean;
    diagnostic?: string;
  } = localRevision
    ? await observeApprovedRevisionBatch(projectRoot, localRevision)
    : localRollback ? { state: "current", candidates: [], rollback_pending: true }
    : localUpdate ? { state: "missing", candidates: [], revision_pending: true }
    : { state: "missing", candidates: [] };
  const productionCandidates = await readCandidateRecords(projectRoot);
  // Revision delivery remains a temporary checkpoint even with the new
  // requirements protocol. It must not be hidden by the absence of a stage.
  const indexerDelivery = production || !localRevision
    ? undefined : await readRevisionDelivery(projectRoot);
  const indexerDrafts = productionCandidates.filter(candidate => candidate.status === "draft");
  const indexerRejected = productionCandidates.filter(candidate => candidate.status === "rejected");
  const draftCollections = [...new Set(indexerDrafts.map((candidate) => candidate.collection))].sort();
  // Output-only maintenance owns this evaluation; an unfinished production
  // ledger must not hide package configuration/Review recovery gates.
  const maintenanceOutputOnly = navigationOnly || maintenance?.input.operation === "rebuild" || maintenance?.phase === "finishing" ||
    (maintenance?.phase === "cancelling" && indexerDrafts.length === 0);
  const sourceUpdate = !maintenance && !localRevision && !localUpdate && !localRollback && !production && draftStatus.count === 0 && approvedPages > 0
    ? await import("./pendingSourceUpdates.js").then(({ inspectPendingSourceUpdates }) => inspectPendingSourceUpdates(projectRoot))
    : undefined;
  // An explicitly prepared revision/update is a new task, not a request to
  // restore the production that previously cleared its temporary workspace.
  const observation: ContextWorkflowObservation = {
    versionCurrent: phaseStatus.projectEntryValid && !deferDeliveryChecks ? (await inspectWorkspaceVersion(projectRoot)).current : false,
    maintenanceQueued: maintenanceState.pending.length > 0,
    versionDeferred: localRevision?.version_deferred === true || await versionDeferred(projectRoot),
    translationRouteSatisfied: phaseStatus.projectEntryValid && !deferDeliveryChecks
      ? await inspectSiteTranslations(projectRoot, packages).then(result => result.route_satisfied, () => false) : true,
    taskPreparation,
    localRevisionActive: !!localRevision || !!localUpdate,
    sourceUpdatePending: sourceUpdate?.state === "pending",
    unfinishedIndexerTasks: false,
    ...(production ? { productionState: await productionRequirementsAreCurrent(projectRoot, production)
      ? dispatchProductionStage(production, productionCapabilitiesSchema.parse({})).state : "active" as const,
      productionDelivery: !!production.delivery && await productionRequirementsAreCurrent(projectRoot, production) } : {}),
    projectRoot,
    projectEntryValid: phaseStatus.projectEntryValid,
    stateDiagnostics: [
      ...sourceStatus.diagnostics,
      ...packageFreshnessStatus.diagnostics,
      ...packageTemplateReviews.flatMap((review) =>
        review.diagnostic === undefined ? [] : [review.diagnostic]
      ),
      ...draftStatus.diagnostics,
      ...verifyStatus.diagnostics,
    ],
    sourceCount: sources.length + documentSources.length,
    repoSources: sources.map((source) => ({ id: source.id ?? source.name, name: source.name })),
    readyRepoSources,
    documentSources: revisionDocuments,
    capturedDocumentSources: revisionDocuments.filter(source => source.snapshotReady).length,
    phases,
    packages,
    packageFreshness,
    packageTemplateReviews,
    runtimeEvents,
    pendingCaptureCommands: pendingCapture.commands,
    missingCaptureSources: pendingCapture.missingSources,
    evidenceWarnings,
    verifyErrors,
    projectionRefreshIssues,
    verifyIssues: verifyStatus.issues,
    draftCandidates: indexerDrafts.length,
    rejectedCandidates: indexerRejected.length,
    draftCollections,
    ...(draftStatus.candidateSetDigest === undefined || indexerDrafts.length === 0
      ? {}
      : { candidateSetDigest: draftStatus.candidateSetDigest }),
    approvedPages,
    close: closeStatus,
    indexerRegistry,
    indexerCandidateCompile: { partial_delivery: indexerDelivery?.partial !== undefined, state: maintenanceOutputOnly ? "current" : indexerCandidateCompile.state,
      delivery_ready: !maintenanceOutputOnly && indexerDelivery?.partial !== undefined,
      maintenance_output_only: maintenanceOutputOnly,
      ...(indexerCandidateCompile.rollback_pending ? { rollback_pending: true } : {}),
      ...(!maintenanceOutputOnly && indexerCandidateCompile.revision_pending ? { revision_pending: true } : {}),
      ...(maintenanceOutputOnly || indexerDelivery === undefined ? {} : { delivery_pending: true }) },
  };
  const workflowSnapshot = await evaluateContextWorkflow({
    observation,
    authorities,
    ...(options.resourceReceipts === undefined
      ? {}
      : { resourceReceipts: options.resourceReceipts }),
    ...(options.resourceReceiptsReference === undefined
      ? {}
      : { resourceReceiptsReference: options.resourceReceiptsReference }),
  });
  const statusProjectionStarted = performance.now();
  const baseWorkflow = projectContextWorkflowStatus(workflowSnapshot);
  const indexerRoute = await projectCurrentIndexerWorkflowRoute({
      projectRoot,
      route: baseWorkflow.current,
      authorities,
      managed: options.managed === true,
    });
  const capturePlanning = !production && !localRevision && !localUpdate
    ? await productionStartForCapturedSources(projectRoot, indexerRoute, documentSources) : undefined;
  const currentRoute = capturePlanning?.route ?? indexerRoute;
  const deferredCaptureSources = productionCapture?.deferred ?? capturePlanning?.deferred ?? [];
  const workflow = {
    ...baseWorkflow,
    ...(currentRoute === undefined ? {} : { current: currentRoute }),
    ...(currentRoute === undefined ? {} : { revision: currentRoute.revision }),
    ...(currentRoute?.node === "advance-knowledge-maintenance" ? { status: "actionable" as const } : {}),
    ...(currentRoute?.reason_code.startsWith("route.production.") ? { status: currentRoute.availability === "requires-user"
      ? "waiting-user" as const : currentRoute.availability === "blocked" ? "blocked" as const : "actionable" as const } : {}),
  };
  await recordWorkflowEvaluation(projectRoot, workflow);
  const routeProjection = projectWorkflowRoute({
    workflow,
    observation: workflowSnapshot.observation,
  });
  const status: ProjectStatus = {
    ...(sourceUpdate ? { sourceUpdate } : {}),
    ...(observation.versionDeferred ? { versionDeferred: true as const } : {}),
    repoContent: await inspectRepoContentLinks(projectRoot),
    projectRoot,
    sourceCount: observation.sourceCount,
    readySources,
    draftCandidates: indexerDrafts.length,
    approvedPages,
    approvedCollections,
    distFiles,
    ...routeProjection,
    ...(options.managed === true
      ? { executionMode: { mode: "managed" as const, scope: "current-conversation" as const } }
      : {}),
    workflow,
    sourceSummary: {
      repo: { total: sourceStatuses.length, ready: readyRepoSources },
      document: { total: documentSources.length, captured: capturedDocumentSources },
      total: observation.sourceCount,
      ready: readySources,
    },
    sources: sourceStatuses,
    documentSources,
    phases: phases.map((phase) => phase.id),
    packages: packageFreshness,
    packageTemplateReviews,
    pendingCapturePhases: pendingCapture.phaseIds,
    ...(deferredCaptureSources.length ? { deferredCaptureSources } : {}),
    evidenceStatus,
    evidenceWarnings,
    close: closeStatus,
    indexerRegistry: { state: indexerRegistry.state },
    indexerCandidateCompile: { state: indexerCandidateCompile.state,
      ...(indexerCandidateCompile.rollback_pending ? { rollback_pending: true } : {}),
      ...(indexerCandidateCompile.revision_pending ? { revision_pending: true } : {}),
      ...(indexerDelivery === undefined ? {} : { delivery_pending: true }) },
    packageCount: packages.length,
    verifyErrors,
    verifyWarnings,
    projectionRefreshIssues,
    diagnostics: [
      ...documentSources.flatMap(source => source.acquisitionWarning ? [source.acquisitionWarning.message] : []),
      ...(deferDeliveryChecks ? ["Delivery checks were not run for this progress query. Use context verify for a current workspace audit; delivery actions check their inputs."] : []),
      ...phaseStatus.diagnostics,
      ...sourceStatus.diagnostics,
      ...packageFreshnessStatus.diagnostics,
      ...closeStatus.diagnostics,
      ...draftStatus.diagnostics,
      ...(indexerCandidateCompile.state === "invalid" &&
          indexerCandidateCompile.diagnostic !== undefined
        ? [`Indexer Candidate compile invalid: ${indexerCandidateCompile.diagnostic}`]
        : []),
      ...verifyStatus.diagnostics,
      ...(projectionRefreshIssues > 0
        ? [`verify info approved-projection-stale: ${projectionRefreshIssues} derived projection issue(s) will be rebuilt by context close`]
        : compactProjectVerifyDiagnostics(verifyStatus.issues)),
    ],
  };
  const projectedStatus = withContentAddressedWorkflowResources(
    status,
    options.resourceReceipts,
  );
  await recordContextDebugPerformance({
    projectRoot,
    operation: "status.projection",
    durationMs: performance.now() - statusProjectionStarted,
    outcome: "success",
    counters: { status_projection_count: 1 },
  });
  return {
    status: projectedStatus,
    observation,
    authorities,
  };
}

export async function collectProjectStatusSnapshot(
  projectRoot: string,
  options: CollectProjectStatusOptions = {},
): Promise<ProjectStatusSnapshot> {
  return withCommandReadCache(() => measureContextDebugOperation({
    projectRoot,
    operation: "status.snapshot-build",
    counters: { status_rebuild_count: 1 },
  }, () => collectProjectStatusSnapshotInternal(projectRoot, options)));
}

export async function reevaluateProjectStatusWorkflow(input: {
  snapshot: ProjectStatusSnapshot;
  resourceReceipts?: ResourceReadReceiptSet;
  resourceReceiptsReference?: string;
}): Promise<ProjectStatus> {
  const workflowSnapshot = await evaluateContextWorkflow({
    observation: input.snapshot.observation,
    authorities: input.snapshot.authorities,
    ...(input.resourceReceipts === undefined
      ? {}
      : { resourceReceipts: input.resourceReceipts }),
    ...(input.resourceReceiptsReference === undefined
      ? {}
      : { resourceReceiptsReference: input.resourceReceiptsReference }),
  });
  const statusProjectionStarted = performance.now();
  const baseWorkflow = projectContextWorkflowStatus(workflowSnapshot);
  const currentRoute = await projectCurrentIndexerWorkflowRoute({
      projectRoot: input.snapshot.observation.projectRoot,
      route: baseWorkflow.current,
      authorities: input.snapshot.authorities,
      managed: contextWorkflowAuthorities({ managed: true }).every((authority) =>
        input.snapshot.authorities.includes(authority)
      ),
    });
  const workflow = {
    ...baseWorkflow,
    ...(currentRoute === undefined ? {} : { current: currentRoute }),
    ...(currentRoute === undefined ? {} : { revision: currentRoute.revision }),
    ...(currentRoute?.node === "advance-knowledge-maintenance" ? { status: "actionable" as const } : {}),
    ...(currentRoute?.reason_code.startsWith("route.production.") ? { status: currentRoute.availability === "requires-user"
      ? "waiting-user" as const : currentRoute.availability === "blocked" ? "blocked" as const : "actionable" as const } : {}),
  };
  await recordWorkflowEvaluation(input.snapshot.observation.projectRoot, workflow);
  const routeProjection = projectWorkflowRoute({
    workflow,
    observation: input.snapshot.observation,
  });
  const status = withContentAddressedWorkflowResources({
    ...input.snapshot.status,
    ...routeProjection,
    workflow,
  }, input.resourceReceipts);
  await recordContextDebugPerformance({
    projectRoot: input.snapshot.observation.projectRoot,
    operation: "status.projection",
    durationMs: performance.now() - statusProjectionStarted,
    outcome: "success",
    counters: { status_projection_count: 1 },
    data: { reuse_observation: true },
  });
  return status;
}

export async function collectProjectStatus(
  projectRoot: string,
  options: CollectProjectStatusOptions = {},
): Promise<ProjectStatus> {
  return (await collectProjectStatusSnapshot(projectRoot, options)).status;
}
import { withCommandReadCache } from "./commandReadCache.js";

/** A knowledge-map-only change still owes its version or build. Judged against the
 * last version record, not the working tree: (1) since the commit that last recorded a
 * version, the knowledge map changed and nothing else under knowledge/, sources/ or src/; or
 * (2) the latest version records only navigation and its packages are not confirmed
 * built. (1) takes a few Git calls; (2) runs the build freshness check only after a
 * navigation-only version. */
async function navigationOnlyChange(projectRoot: string, packages: Parameters<typeof readPackageFreshnessStatus>[1]): Promise<boolean> {
  const { KNOWLEDGE_MAP_PATH } = await import("./knowledgeMap.js");
  const { excludedWorkspaceContent } = await import("./workspaceContentSnapshot.js");
  const { execFile } = await import("node:child_process");
  const git = (...args: string[]) => new Promise<string | undefined>(done => execFile("git", ["-C", projectRoot, ...args],
    { env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" }, timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => done(error ? undefined : stdout)));
  const recorded = (await git("log", "-1", "--format=%H", "--", "changelog.yaml"))?.trim();
  if (recorded) {
    const changed = [...(await git("diff", "--name-only", "--relative", recorded, "--"))?.split("\n") ?? [],
      ...(await git("ls-files", "--others", "--exclude-standard"))?.split("\n") ?? []]
      .filter(path => path && path !== "package.json" && !excludedWorkspaceContent(path));
    // Notes beside the workspace (README, TODO) do not need production; articles, sources and project code do.
    if (changed.includes(KNOWLEDGE_MAP_PATH) && changed.every(path => path === KNOWLEDGE_MAP_PATH || !/^(?:knowledge|sources|src)\//u.test(path))) return true;
  }
  const latest = (await readWorkspaceChangelog(projectRoot).catch(() => []))[0];
  if (!latest || !latest.triggers.every(trigger => trigger.kind === "navigation")) return false;
  // The build's own freshness check decides; a missing local build record is not a finished build.
  const freshness = await readPackageFreshnessStatus(projectRoot, packages);
  return freshness.diagnostics.length > 0 || freshness.packages.length < packages.length ||
    freshness.packages.some(item => item.state !== "ready");
}

/** At the capture Gate with no production stage, requirements whose documents
 * are all captured may start production now: the Route adds the exact
 * prepare-current command, and the waiting documents are captured later. */
async function productionStartForCapturedSources(projectRoot: string, route: ContextResolvedWorkflowRoute | undefined,
  documents: readonly DocumentSourceStatus[]) {
  if (!route || !["authorize-document-capture", "capture-next"].includes(route.node)) return undefined;
  const inspected = await inspectProductionRequirements(projectRoot).catch(() => undefined);
  if (!inspected) return undefined;
  const { targets, deferred } = capturedRequirementTargets(inspected.requirements, documents);
  if (targets.length === 0 || deferred.length === 0) return undefined;
  const request = await productionPlanningRequest(projectRoot).catch(() => undefined);
  if (!request) return undefined;
  const command = `context action prepare-current --revision ${request.revision} ${targets.map(target => `--source ${target}`).join(" ")} --format json`;
  return { deferred, route: { ...route,
    summary: [route.summary, `To start production now for requirements whose documents are already captured, run ${command}. ` +
      `These documents stay registered and are captured when their read permission is given: ${deferred.join(", ")}.`].filter(Boolean).join(" "),
    commands: [...route.commands, { command, effect: "write" as const, availability: "immediate" as const, managed_execution: "agent-required" as const }] } };
}
