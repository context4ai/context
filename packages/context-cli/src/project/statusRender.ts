import { formatFeedback } from "../lib/cliFeedback.js";
import type { ProjectStatus } from "./statusTypes.js";
import { VERSION_DEFERRAL_MESSAGE } from "./versionDeferral.js";
import { repoContentLinksNeedRepair } from "./repoContentLinks.js";

export function formatProjectStatus(status: ProjectStatus, options: { full?: boolean } = {}): string {
  const repoSourceLines = status.sources.filter(source => options.full || !source.ready || source.diagnostics.length > 0).map((source) =>
      `source ${source.name}: ${source.ready ? "ready" : "not-ready"}${source.access && source.access !== "local" ? `, access=${source.access}` : ""} ` +
      `(local=${source.local ?? "-"}, ref=${source.ref}, materialized=${source.materialized ? "yes" : "no"})`
    );
  const documentSourceLines = status.documentSources.filter(source => options.full || !source.snapshotReady || source.diagnostics.length > 0 || source.missing_resources).map((source) =>
    `source ${source.name}: ${source.snapshotReady ? "captured" : "needs-capture"} ` +
    `(type=${source.type}, materialized=${source.materializedAt}, manifest=${source.manifest})`
  );
  const sourceLines = repoSourceLines.length + documentSourceLines.length === 0
    ? [status.sourceCount ? "All sources are ready." : "sources: none"]
    : [...repoSourceLines, ...documentSourceLines];
  const diagnostics = status.sources.flatMap((source) =>
    source.diagnostics.map((diagnostic) => `diagnostic ${source.name}: ${diagnostic}`)
  );
  const documentDiagnostics = status.documentSources.flatMap((source) =>
    source.diagnostics.map((diagnostic) => `diagnostic ${source.name}: ${diagnostic}`)
  );
  const projectDiagnostics = status.diagnostics.map((diagnostic) => `diagnostic project: ${diagnostic}`);
  const hints = status.sources.flatMap((source) =>
    source.agent_hints.map((hint) => `agent hint ${source.name}: ${hint}`)
  );
  const documentHints = status.documentSources.flatMap((source) =>
    [...source.agent_hints.map((hint) => `agent hint ${source.name}: ${hint}`),
      ...(source.missing_resources ? [`retry missing resources ${source.name}: ${source.missing_resources.retry_action.command}; input=${JSON.stringify(source.missing_resources.retry_action.input)}`] : [])]
  );
  const packageLines = status.packages.length === 0
    ? ["packages: none"]
    : status.packages.map((pkg) =>
      `package ${pkg.name}: ${pkg.state} (kind=${pkg.kind}, inputs=${pkg.inputFiles}, outputs=${pkg.outputFiles})`
    );
  return formatFeedback({
    symbol: status.verifyErrors > 0 || status.diagnostics.length > 0 ? "⚠" : "✓",
    action: "inspected",
    subject: "context project",
    headline: status.state,
    body: [
      "**Next action**:",
      `- ${status.next}`,
      `- human gate → ${status.routing.human_gate.required ? `${status.routing.human_gate.kind} (${status.routing.human_gate.confirmation}, ${status.routing.human_gate.persistence})` : "none"}`,
      ...(status.routing.configuration === undefined
        ? []
        : [`- configuration → ${status.routing.configuration.file}: ${status.routing.configuration.action}`]),
      ...status.routing.command_plan.map((item) => `- command (${item.availability}) → \`${item.command}\``),
      "",
      "**Project**:",
      `- root → \`${status.projectRoot}\``,
      ...(status.repoContent ?? []).map(item => `- repository content ${item.name}: ${item.status}${item.message ? ` — ${item.message}` : ""}`),
      ...(repoContentLinksNeedRepair(status.repoContent ?? []) ? ["- repair view → `context source ensure repo-content --format json` (does not change original content)"] : []),
      `- state: ${status.state}`,
      ...(status.executionMode !== undefined
        ? [`- execution mode: ${status.executionMode.mode} (${status.executionMode.scope})`]
        : []),
      `- sources: ${status.readySources}/${status.sourceCount} ready`,
      ...(status.versionDeferred ? [`- version: deferred to the last batch of a refresh. ${VERSION_DEFERRAL_MESSAGE}`] : []),
      ...(status.sourceUpdate?.issues.length ? [`- source updates: ${status.sourceUpdate.state} (${status.sourceUpdate.issues.map(issue => `${issue.source_ref ?? "workspace"}: ${issue.reason_code}`).join("; ")}); select scope with \`context update --schema --format json\``] : []),
      `- draft candidates: ${status.draftCandidates}`,
      `- approved pages: ${status.approvedPages}`,
      `- packages: ${status.packageCount}`,
      `- dist files: ${status.distFiles}`,
      `- phases: ${options.full ? status.phases.join(", ") || "none" : status.phases.length}`,
      `- pending capture phases: ${status.pendingCapturePhases.length}`,
      ...(status.deferredCaptureSources?.length ? [`- deferred capture: ${status.deferredCaptureSources.join(", ")}`] : []),
      `- indexer registry: ${status.indexerRegistry.state}`,
      `- indexer candidate compile: ${status.indexerCandidateCompile.state}`,
      `- close: ${status.close.state}`,
      `- evidence status: ${status.evidenceStatus}`,
      `- evidence warning: ${status.evidenceWarnings}`,
      `- verify: ${status.verifyErrors} error(s), ${status.verifyWarnings} warning(s)`,
      `- projection refresh: ${status.projectionRefreshIssues} derived issue(s)`,
      "",
      "**Sources**:",
      ...sourceLines.map((line) => `- ${line}`),
      ...(options.full ? [] : ["- expand phases and sources → `context status --view full`"]),
      "",
      "**Packages**:",
      ...packageLines.map((line) => `- ${line}`),
      projectDiagnostics.length + diagnostics.length + documentDiagnostics.length + hints.length + documentHints.length > 0 ? "" : undefined,
      projectDiagnostics.length + diagnostics.length + documentDiagnostics.length > 0 ? "**Diagnostics**:" : undefined,
      ...projectDiagnostics.map((line) => `- ${line}`),
      ...diagnostics.map((line) => `- ${line}`),
      ...documentDiagnostics.map((line) => `- ${line}`),
      hints.length + documentHints.length > 0 ? "" : undefined,
      hints.length + documentHints.length > 0 ? "**Hints**:" : undefined,
      ...hints.map((line) => `- ${line}`),
      ...documentHints.map((line) => `- ${line}`),
    ],
    next: status.next,
  });
}
