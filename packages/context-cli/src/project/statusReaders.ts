import { existsSync, readFileSync } from "node:fs";
import { readCommandDirectory } from "./commandReadCache.js";
import { join } from "node:path";
import type {
  FileSourceRegistryEntry,
  LarkSourceRegistryEntry,
  KnowledgeCollection,
  PackageDefinition,
  PhaseDefinition,
} from "@c4a/context";
import { ContextError } from "../lib/errors.js";
import { fileSourceIncludeMismatchDiagnostic } from "./documentCapture.js";
import { documentSnapshotFidelityState, readDocumentSnapshotCaptureReport } from "./documentSnapshotFidelity.js";
import {
  detectDocumentSiteFiles,
  documentSiteConfigHint,
  manifestUsesMdxJsonDocs,
  projectUsesMdxJsonDocsForSource,
} from "./documentSiteDetection.js";
import { readDocumentSourcesRegistry } from "./documentSources.js";
import { larkSnapshotIdentityDiagnostic } from "./larkSourceIdentity.js";
import { collectPackageFreshness, type PackageFreshness } from "./packageBuilder.js";
import { documentSnapshotLookup } from "./documentBatchManifest.js";
import { diagnoseRepoSources, listRepoSources, type RepoSourceRecord, type RepoSourceStatus } from "./repoSources.js";
import { AUTHORIZATION_REQUIRED, repositoryAccess, sourceMode } from "./remoteSourceAccess.js";
import { loadSourcesRegistry } from "@c4a/context";
import { readProjectCloseStatus, type ProjectCloseStatus } from "./close.js";
import type {
  DocumentSourceStatus,
} from "./statusTypes.js";
import { readCandidateRecords } from "./candidateLedger.js";
import { candidateSetHash } from "./reviewShared.js";
import { verifyProjectWorkspace, type ProjectVerifyIssue } from "./verify.js";
import { loadContextProjectModule } from "./workspace.js";

export async function countFiles(root: string, predicate: (relPath: string) => boolean): Promise<number> {
  if (!existsSync(root)) return 0;
  let count = 0;
  const visit = async (dir: string, prefix = ""): Promise<void> => {
    const entries = await readCommandDirectory(dir);
    for (const entry of entries) {
      const rel = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) await visit(abs, rel);
      else if (entry.isFile() && predicate(rel)) count++;
    }
  };
  await visit(root);
  return count;
}

function errorMessage(error: unknown): string {
  if (error instanceof ContextError) {
    const next = error.detail?.next;
    return typeof next === "string" && next.length > 0
      ? `${error.message}; next: ${next}`
      : error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

export async function readDraftCandidateStatus(projectRoot: string): Promise<{
  count: number;
  rejectedCount: number;
  collections: KnowledgeCollection[];
  candidateSetDigest?: string;
  diagnostics: string[];
}> {
  try {
    const rows = (await readCandidateRecords(projectRoot)).filter((row) =>
      row.candidate_type === "indexer-artifact"
    );
    const drafts = rows.filter((row) => row.status === "draft");
    const rejected = rows.filter((row) => row.status === "rejected");
    return {
      count: drafts.length,
      rejectedCount: rejected.length,
      collections: [...new Set(drafts.map((row) => row.collection))].sort(),
      ...(drafts.length > 0 ? { candidateSetDigest: candidateSetHash(drafts) } : {}),
      diagnostics: [],
    };
  } catch (error) {
    if (error instanceof ContextError) {
      return {
        count: 0,
        rejectedCount: 0,
        collections: [],
        diagnostics: [error.message],
      };
    }
    throw error;
  }
}

export async function loadStatusPhases(projectRoot: string): Promise<{
  phases: PhaseDefinition[];
  packages: PackageDefinition[];
  diagnostics: string[];
  projectEntryValid: boolean;
}> {
  try {
    const project = await loadContextProjectModule(projectRoot);
    return {
      phases: [...project.project.phases],
      packages: [...project.project.packages],
      diagnostics: [],
      projectEntryValid: true,
    };
  } catch (error) {
    return {
      phases: [],
      packages: [],
      diagnostics: [`project entry src/index.ts failed to load: ${errorMessage(error)}`],
      projectEntryValid: false,
    };
  }
}

export async function readSourceStatus(projectRoot: string): Promise<{
  sources: RepoSourceRecord[];
  sourceStatuses: RepoSourceStatus[];
  documentSources: DocumentSourceStatus[];
  diagnostics: string[];
}> {
  const diagnostics: string[] = [];
  let sources: RepoSourceRecord[] = [];
  let sourceStatuses: RepoSourceStatus[] = [];
  let documentSources: DocumentSourceStatus[] = [];
  try {
    sources = await listRepoSources(projectRoot);
    sourceStatuses = sources.length > 0 ? await diagnoseRepoSources({ projectRoot }) : [];
    if (sourceStatuses.length && sourceMode() !== "local") sourceStatuses = await withSourceAccess(projectRoot, sourceStatuses);
  } catch (error) {
    diagnostics.push(errorMessage(error));
  }
  try {
    const registry = await readDocumentSourcesRegistry(projectRoot);
    const manifests = new Map<string, ReturnType<typeof documentSnapshotLookup>>();
    documentSources = await Promise.all([
      ...registry.files.map((source) => documentSourceStatus(projectRoot, "file", source, manifests)),
      ...registry.larks.map((source) => documentSourceStatus(projectRoot, "lark", source, manifests)),
      ...await (await import("./managedDocumentStatus.js")).boundManagedDocumentStatuses(projectRoot, registry),
    ]);
    diagnostics.push(...documentSources.flatMap((source) => source.workspaceDiagnostics));
  } catch (error) {
    diagnostics.push(errorMessage(error));
  }
  return {
    sources,
    sourceStatuses,
    documentSources,
    diagnostics,
  };
}

/** A source Sourcegraph serves needs no checkout for updates, revisions and verification,
 * so its checkout diagnostics would only lead to an unnecessary clone. */
export async function withSourceAccess(projectRoot: string, statuses: RepoSourceStatus[]): Promise<RepoSourceStatus[]> {
  const registry = await loadSourcesRegistry({ rootDir: projectRoot });
  return Promise.all(statuses.map(async status => {
    const entry = registry.repos.find(item => item.name === status.name || item.id === status.name);
    if (!entry) return status;
    const access = await repositoryAccess(projectRoot, `repo:${status.name}`, entry);
    if (access.access === "remote") {
      return { ...status, access: "remote" as const, remote_access: { site: access.site, repository: access.repository, commit: access.commit },
        diagnostics: [`read from Sourcegraph ${access.site} (${access.repository} at ${access.commit}); updates, revisions and verification need no local checkout. `
          + "Writing new pages or parsing code still needs one."],
        agent_hints: status.agent_hints.filter(hint => !hint.startsWith("repo-local-checkout")) };
    }
    // Waiting for authorization is not a reason to clone: the step is reported once, at top level.
    if (access.access === "skipped" && access.reason_code === AUTHORIZATION_REQUIRED) {
      return { ...status, access: "skipped" as const, access_reason: access.reason, access_reason_code: access.reason_code,
        diagnostics: ["waiting for Sourcegraph authorization (see source_authorization); a local checkout is needed only to write new pages or parse code."],
        agent_hints: status.agent_hints.filter(hint => !hint.startsWith("repo-local-checkout")) };
    }
    // Remote mode never reads the checkout, so its state is not advice either.
    if (access.access === "skipped" && sourceMode() === "remote") {
      return { ...status, access: "skipped" as const, access_reason: access.reason, access_reason_code: access.reason_code,
        diagnostics: [`not read in remote mode: ${access.reason}`], agent_hints: [] };
    }
    return { ...status, access: access.access, ...(access.reason ? { access_reason: access.reason } : {}),
      ...(access.access === "skipped" ? { access_reason_code: access.reason_code } : {}) };
  }));
}

export async function readVerifyStatus(
  projectRoot: string,
): Promise<{ issues: ProjectVerifyIssue[]; diagnostics: string[] }> {
  try {
    return {
      issues: (await verifyProjectWorkspace(projectRoot)).issues,
      diagnostics: [],
    };
  } catch (error) {
    return {
      issues: [],
      diagnostics: [errorMessage(error)],
    };
  }
}

export async function readPackageFreshnessStatus(projectRoot: string, packages: readonly PackageDefinition[]): Promise<{
  packages: PackageFreshness[];
  diagnostics: string[];
}> {
  try {
    return {
      packages: await collectPackageFreshness(projectRoot, packages),
      diagnostics: [],
    };
  } catch (error) {
    return {
      packages: [],
      diagnostics: [errorMessage(error)],
    };
  }
}

export async function readCloseStatus(projectRoot: string): Promise<ProjectCloseStatus> {
  try {
    return await readProjectCloseStatus(projectRoot);
  } catch (error) {
    return {
      state: "stale",
      diagnostics: [errorMessage(error)],
    };
  }
}

function defaultDocumentMaterializedAt(type: "file" | "lark", name: string): string {
  return `sources/${type}/${name}`;
}

function defaultDocumentManifest(materializedAt: string): string {
  return `${materializedAt}/manifest.json`;
}

async function documentSourceStatus(
  projectRoot: string,
  type: "file",
  source: FileSourceRegistryEntry,
  manifests: Map<string, ReturnType<typeof documentSnapshotLookup>>,
): Promise<DocumentSourceStatus>;
async function documentSourceStatus(
  projectRoot: string,
  type: "lark",
  source: LarkSourceRegistryEntry,
  manifests: Map<string, ReturnType<typeof documentSnapshotLookup>>,
): Promise<DocumentSourceStatus>;
async function documentSourceStatus(
  projectRoot: string,
  type: "file" | "lark",
  source: FileSourceRegistryEntry | LarkSourceRegistryEntry,
  manifests: Map<string, ReturnType<typeof documentSnapshotLookup>>,
): Promise<DocumentSourceStatus> {
  const materializedAt = source.materializedAt ?? defaultDocumentMaterializedAt(type, source.name);
  const manifest = source.snapshot?.manifest ?? defaultDocumentManifest(materializedAt);
  const readiness = documentSnapshotReadiness({
    projectRoot,
    manifests,
    type,
    sourceName: source.name,
    materializedAt,
    manifest,
    ...(type === "file" ? { fileSource: source as FileSourceRegistryEntry } : {}),
    ...(type === "lark" ? { larkSource: source as LarkSourceRegistryEntry } : {}),
  });
  const documentSiteHint = type === "file"
    ? await documentSourceSiteHint({
        projectRoot,
        source: source as FileSourceRegistryEntry,
        snapshotConfigured: readiness.snapshotConfigured,
      })
    : null;
  const agentHints = readiness.ready
    ? []
    : [readiness.resourceMaterialization?.status === "error"
        ? "document-resource-materialization-recapture-required"
        : readiness.captureFidelity?.evidence_status === "error"
        ? "document-capture-fidelity-recapture-required"
        : "document-source-not-captured"];
  if (documentSiteHint !== null) agentHints.push(documentSiteHint);
  return {
    type,
    ...(source.id !== source.name ? { id: source.id } : {}),
    name: source.name,
    ...(type === "file" && "local" in source && source.local !== undefined ? { local: source.local } : {}),
    ...(type === "lark" && "url" in source && source.url !== undefined ? { url: source.url } : {}),
    materializedAt,
    manifest,
    snapshotReady: readiness.ready,
    ...(readiness.snapshotHash === undefined ? {} : { snapshotHash: readiness.snapshotHash }),
    ...(readiness.normalizerVersion === undefined ? {} : { normalizerVersion: readiness.normalizerVersion }),
    ...(readiness.captureFidelity === undefined ? {} : { captureFidelity: readiness.captureFidelity }),
    ...(readiness.resourceMaterialization === undefined ? {} : { resourceMaterialization: readiness.resourceMaterialization }),
    ...(type === "lark" && readiness.resourceMaterialization?.items.some(item => item.status === "failed") ? {
      missing_resources: {
        items: readiness.resourceMaterialization.items.filter(item => item.status === "failed"),
        retry_action: { command: `context run capture:lark:${source.name} --input - --format json`,
          input: { refresh_sources: [`lark:${source.name}`] } },
      },
    } : {}),
    diagnostics: readiness.diagnostics,
    agent_hints: agentHints,
    workspaceDiagnostics: readiness.workspaceDiagnostics,
  };
}

async function documentSourceSiteHint(input: {
  projectRoot: string;
  source: FileSourceRegistryEntry;
  snapshotConfigured?: boolean | undefined;
}): Promise<string | null> {
  const detection = await detectDocumentSiteFiles({
    projectRoot: input.projectRoot,
    local: input.source.local,
  });
  let processorConfigured = false;
  try {
    const loaded = await loadContextProjectModule(input.projectRoot);
    processorConfigured = projectUsesMdxJsonDocsForSource({
      phases: loaded.project.phases,
      source: input.source,
    });
  } catch {
    processorConfigured = false;
  }
  return documentSiteConfigHint({
    sourceName: input.source.name,
    detection,
    processorConfigured,
    snapshotConfigured: input.snapshotConfigured,
  });
}

function documentSnapshotReadiness(input: {
  projectRoot: string;
  manifests: Map<string, ReturnType<typeof documentSnapshotLookup>>;
  type: "file" | "lark";
  sourceName: string;
  materializedAt: string;
  manifest: string;
  fileSource?: FileSourceRegistryEntry;
  larkSource?: LarkSourceRegistryEntry;
}): {
  ready: boolean;
  diagnostics: string[];
  workspaceDiagnostics: string[];
  snapshotConfigured?: boolean;
  snapshotHash?: string;
  normalizerVersion?: string;
  captureFidelity?: NonNullable<DocumentSourceStatus["captureFidelity"]>;
  resourceMaterialization?: NonNullable<DocumentSourceStatus["resourceMaterialization"]>;
} {
  const manifestPath = join(input.projectRoot, input.manifest);
  if (!existsSync(manifestPath)) {
    return {
      ready: false,
      diagnostics: [`snapshot is missing: ${input.manifest}`],
      workspaceDiagnostics: [],
    };
  }
  try {
    let lookup = input.manifests.get(manifestPath);
    if (!lookup) {
      try { lookup = documentSnapshotLookup(JSON.parse(readFileSync(manifestPath, "utf8")) as unknown); }
      catch (error) { lookup = () => { throw error; }; }
      input.manifests.set(manifestPath, lookup);
    }
    const manifest = lookup(input.sourceName);
    if (manifest === null) {
      return {
        ready: false,
        diagnostics: [`snapshot batch has no captured entry for ${input.sourceName}`],
        workspaceDiagnostics: [],
      };
    }
    const snapshotConfigured = input.fileSource !== undefined ? manifestUsesMdxJsonDocs(manifest) : undefined;
    if (manifest.source_type !== input.type || manifest.source_name !== input.sourceName) {
      return {
        ready: false,
        diagnostics: [`snapshot manifest source does not match registry source: ${input.manifest}`],
        workspaceDiagnostics: [],
        ...(snapshotConfigured !== undefined ? { snapshotConfigured } : {}),
      };
    }
    if (input.fileSource !== undefined) {
      const includeMismatch = fileSourceIncludeMismatchDiagnostic({
        manifest,
        source: input.fileSource,
        projectRoot: input.projectRoot,
        materializedAt: input.materializedAt,
      });
      if (includeMismatch !== null) {
        return {
          ready: false,
          diagnostics: [includeMismatch],
          workspaceDiagnostics: [],
          ...(snapshotConfigured !== undefined ? { snapshotConfigured } : {}),
        };
      }
    }
    if (input.larkSource !== undefined) {
      const identityMismatch = larkSnapshotIdentityDiagnostic(input.larkSource, manifest);
      if (identityMismatch !== null) {
        return {
          ready: false,
          diagnostics: [identityMismatch],
          workspaceDiagnostics: [],
        };
      }
    }
    const captureReport = readDocumentSnapshotCaptureReport({
      projectRoot: input.projectRoot,
      materializedAt: input.materializedAt,
      manifest,
    });
    const fidelity = documentSnapshotFidelityState(manifest, captureReport);
    if (fidelity.blocking.length > 0) {
      return {
        ready: false,
        diagnostics: fidelity.blocking,
        workspaceDiagnostics: [],
        ...(fidelity.report !== undefined ? { captureFidelity: fidelity.report } : {}),
        ...(fidelity.resourceMaterialization !== undefined ? { resourceMaterialization: fidelity.resourceMaterialization } : {}),
      };
    }
    const missingFiles = [
      ...manifest.files.map((file) => file.path),
      ...(manifest.assets ?? []).filter((asset) => asset.content_hash !== undefined).map((asset) => asset.path),
    ]
      .filter((path) => !existsSync(join(input.projectRoot, input.materializedAt, path)));
    if (missingFiles.length > 0) {
      return {
        ready: false,
        diagnostics: [`snapshot file is missing: ${input.materializedAt}/${missingFiles[0]}`],
        workspaceDiagnostics: [],
        ...(snapshotConfigured !== undefined ? { snapshotConfigured } : {}),
      };
    }
    return {
      ready: true,
      diagnostics: fidelity.warnings,
      workspaceDiagnostics: [],
      snapshotHash: manifest.snapshot_hash,
      normalizerVersion: manifest.normalizer_version,
      ...(fidelity.report !== undefined ? { captureFidelity: fidelity.report } : {}),
      ...(fidelity.resourceMaterialization !== undefined ? { resourceMaterialization: fidelity.resourceMaterialization } : {}),
      ...(snapshotConfigured !== undefined ? { snapshotConfigured } : {}),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ready: false,
      diagnostics: [`snapshot manifest is invalid: ${input.manifest}: ${message}`],
      // A snapshot is derived from an already registered source. Keep it
      // unreadable, but let the existing capture permission and action rebuild
      // it instead of trapping the workspace at a read-only verify route.
      workspaceDiagnostics: [],
    };
  }
}
