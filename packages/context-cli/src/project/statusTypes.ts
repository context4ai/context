import type { KnowledgeCollection } from "@c4a/context";
import type { DocumentCaptureFidelityReport, DocumentResourceMaterializationReport } from "@c4a/extract";
import type { ProjectCloseStatus } from "./close.js";
import type { PackageFreshness } from "./packageBuilder.js";
import type { PackageTemplateReviewStatus } from "./packageTemplateReview.js";
import type { RepoSourceStatus } from "./repoSources.js";
import type { ContextWorkflowStatus } from "./workflow/workflowTypes.js";

export type EvidenceWarningState = "none" | "degraded" | "stale" | "orphaned";
export type EvidenceStatus =
  | "not-checked"
  | "pass"
  | "pass-with-unverifiable-evidence"
  | "fail";
export type HumanGateKind = string;

export interface ProjectRoutingCommand {
  command: string;
  availability: "immediate" | "after-human-confirmation";
}

export interface ProjectRouting {
  current_state: string;
  recommended_action: string;
  reason: string;
  alternatives: string[];
  human_gate: {
    required: boolean;
    kind: HumanGateKind;
    confirmation: "not-required" | "required-in-current-conversation";
    persistence:
      | "not-applicable"
      | "conversation-only"
      | "workspace-after-command"
      | "defined-by-resolution-action";
    resolution?: "managed-session";
  };
  commands_available: boolean;
  command_plan: ProjectRoutingCommand[];
  configuration?: NonNullable<ContextWorkflowStatus["current"]>["configuration"];
  downstream_impact: string;
  do_not: string[];
}

export interface DocumentSourceStatus {
  type: "file" | "lark" | "note" | "sessions";
  id?: string;
  name: string;
  local?: string;
  url?: string;
  materializedAt: string;
  manifest: string;
  acquisitionWarning?: { code: string; state: string; message: string; retry_command: string };
  snapshotReady: boolean;
  snapshotHash?: string;
  normalizerVersion?: string;
  captureFidelity?: DocumentCaptureFidelityReport;
  resourceMaterialization?: DocumentResourceMaterializationReport;
  missing_resources?: {
    items: DocumentResourceMaterializationReport["items"];
    retry_action: { command: string; input: { refresh_sources: string[] } };
  };
  diagnostics: string[];
  agent_hints: string[];
  workspaceDiagnostics: string[];
}

export interface ProjectStatus {
  /** A batched refresh (more_batches) leaves the workspace version to its last batch. */
  versionDeferred?: true;
  sourceUpdate?: Awaited<ReturnType<typeof import("./pendingSourceUpdates.js").inspectPendingSourceUpdates>>;
  repoContent?: import("./repoContentLinks.js").RepoContentLinkResult[];
  projectRoot: string;
  sourceCount: number;
  readySources: number;
  draftCandidates: number;
  approvedPages: number;
  approvedCollections: KnowledgeCollection[];
  distFiles: number;
  packageCount: number;
  state: string;
  next: string;
  executionMode?: {
    mode: "managed";
    scope: "current-conversation";
  };
  routing: ProjectRouting;
  workflow: ContextWorkflowStatus;
  sourceSummary: {
    repo: { total: number; ready: number };
    document: { total: number; captured: number };
    total: number;
    ready: number;
  };
  sources: RepoSourceStatus[];
  documentSources: DocumentSourceStatus[];
  phases: string[];
  packages: PackageFreshness[];
  packageTemplateReviews: PackageTemplateReviewStatus[];
  pendingCapturePhases: string[];
  /** Registered documents still waiting for capture that the current production request does not need. */
  deferredCaptureSources?: string[];
  evidenceStatus: EvidenceStatus;
  evidenceWarnings: EvidenceWarningState;
  close: ProjectCloseStatus;
  indexerRegistry: {
    state: "missing" | "pending" | "current" | "invalid";
  };
  indexerCandidateCompile: {
    rollback_pending?: boolean;
  revision_pending?: boolean;
    delivery_pending?: boolean;
    state: "missing" | "current" | "stale" | "invalid";
  };
  pendingReview?: {
    scope: "collection" | "all";
    collections: KnowledgeCollection[];
    collection?: KnowledgeCollection;
    count: number;
    command: string;
    candidateSetDigest?: string;
    decisionSource: "user-review" | "managed-session";
  };
  verifyErrors: number;
  verifyWarnings: number;
  projectionRefreshIssues: number;
  diagnostics: string[];
}
