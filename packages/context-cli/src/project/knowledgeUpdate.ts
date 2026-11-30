import { parseFrontmatterLoose } from "./verifyFrontmatter.js";
import { readProductionRequirements, productionRequirementsSchema } from "./productionRequirements.js";
import { revisionStoragePath } from "./maintenanceStorage.js";
import { newKnowledgePageTarget, type NewKnowledgePage } from "./newKnowledgePage.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { type ArticleStructureEntry, validateArticleStructureEntries, indexerCurrentActionInputDefinitions, indexerProtocolDigest, processedScopesSchema, readProcessedScopes,
  processedVersionForScope, } from "@c4a/context";
import { atomicWriteFile } from "../lib/atomicWrite.js";
import { prepareApprovedRevision, readApprovedRevision, targetBytes } from "./approvedRevision.js";
import { readKnowledgeStructure } from "./packageBuildInventory.js";
import { captureProcessedScopes, currentScopeSourceVersion, commitProcessedScopes, migrateUnchangedScopeReferences } from "./processedScopeStorage.js";
import { readProductionStage } from "./productionStageStore.js";
import { readCandidateRecords } from "./candidateLedger.js";
import { withProjectWriteLock } from "./writeLock.js";
import { SubmissionInputError } from "./productionFeedback.js";
import { repoContentScopeMatches } from "@c4a/context";
import { ensureRepoContentLinks } from "./repoContentLinks.js";
import { inspectRepoContentChanges, repoContentImpactReader } from "./repoContentEvidence.js";
import { inspectSettledReferences } from "./settledReferenceRelocation.js";
import { applyFormatOnlyReferences, proposeFormatOnlyReferences, type FormatOnlyProposal } from "./formatOnlyReferences.js";
import { recordFormatOnlyRelocations, settleFormatOnlyUpdate } from "./formatOnlyUpdate.js";
import { inspectPendingSourceUpdates } from "./pendingSourceUpdates.js";
import { beginFormatOnlyUpdate } from "./formatOnlyUpdate.js";
import { readMissingLarkResources } from "./larkCaptureFreshness.js";
import { markSubmissionState } from "./submissionState.js";
import { uncitedRepositoryChanges, type UncitedChanges } from "./uncitedRepositoryChanges.js";
import { collectReferenceEvidence, referenceEvidenceKey, type ReferenceEvidence } from "./articleReferenceObservation.js";
import { fetchSourceCommits } from "./articleSourceReader.js";
import { prepareRepositoryContents, type RepositoryContentPreparation } from "./repoContentPrefetch.js";
import { setVersionDeferral } from "./versionDeferral.js";
import { recordedSourceAccess, recordedSourceAuthorization, repositoryAccess, sourceMode } from "./remoteSourceAccess.js";
import { loadSourcesRegistry } from "@c4a/context";

export const knowledgeUpdateInputSchema = z.object({
  scopes: z.array(z.object({ requirement_ref: z.string().min(1), source_ref: z.string().min(1),
    module_refs: z.array(z.string().min(1)).min(1).optional(), processed_version: z.string().min(1).optional() }).strict()).min(1),
  changes: z.string().optional(),
  /** Another batch of the same refresh follows: defer the workspace version record to the last batch. */
  more_batches: z.literal(true).optional(),
}).strict();
const updateSchema = z.object({
  protocol: z.literal("context.source-update/v1"), revision: z.string(),
  scopes: processedScopesSchema,
  requirements: productionRequirementsSchema.shape.requirements,
  candidates: z.array(z.object({ path: z.string(), title: z.string(), source_refs: z.array(z.string()),
    view_ref: z.string() }).strict()),
  refresh_sources: z.array(z.string().min(1)).min(1).optional(),
  structure_proposal: indexerCurrentActionInputDefinitions.sourceUpdate.omit({ stage: true }).optional(),
  previous_versions: z.array(z.string().nullable()), changes: z.string().optional(), more_batches: z.literal(true).optional(),
  repo_content: z.unknown().optional(),
  scope_pages: z.array(z.string()).optional(),
  changed_references: z.array(z.object({ path: z.string(), section_id: z.string(), state: z.enum(["changed", "unavailable", "not-found", "ambiguous"]),
    source_ref: z.string(), locator: z.unknown(), reason: z.string().optional(), evidence_ref: z.string().optional() }).strict()).optional(),
  reference_evidence: z.array(z.custom<ReferenceEvidence>()).optional(),
  uncited_changes: z.array(z.custom<UncitedChanges>()).optional(),
  reference_groups: z.object({ automatic: z.array(z.string()), needs_decision: z.array(z.string()), unavailable: z.array(z.string()) }).strict().optional(),
  outside_scope: z.array(z.union([
    z.object({ path: z.string(), section_id: z.string(), source_ref: z.string(), state: z.string(), reason: z.string().optional() }).strict(),
    // An unreadable source is listed once with its citation count, not per citation.
    z.object({ source_ref: z.string(), state: z.literal("unavailable"), citations: z.number().int().positive(), reason: z.string().optional() }).strict(),
  ])).optional(),
  expand_scope: z.object({ command: z.string(), source_refs: z.array(z.string()) }).strict().optional(),
  missing_resources: z.array(z.unknown()).optional(),
  format_only_proposals: z.array(z.custom<FormatOnlyProposal>()).optional(),
}).strict();
export type KnowledgeUpdate = z.infer<typeof updateSchema>;

export async function readKnowledgeUpdate(projectRoot: string): Promise<KnowledgeUpdate | undefined> {
  let value: unknown;
  try { value = JSON.parse(await readFile(join(projectRoot, await revisionStoragePath(projectRoot)), "utf8")); }
  catch (error) { if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return undefined; throw error; }
  if (!value || typeof value !== "object" || !("protocol" in value) || value.protocol !== "context.source-update/v1") return undefined;
  const update = updateSchema.parse(value);
  const { revision, ...payload } = update;
  if (indexerProtocolDigest(payload) !== revision) throw new TypeError("Source update request digest is invalid");
  return update;
}

/** A registered commit or current contents the checkout cannot provide would make every
 * affected citation a candidate; stop and report the facts. How to restore them depends
 * on the environment, so no fixed remedy is prescribed. */
function stopOnUnreadableSources(unresolved: Awaited<ReturnType<typeof inspectSettledReferences>>["unresolved"],
  prepared: readonly RepositoryContentPreparation[], network: boolean,
  fetchFailures: ReadonlyMap<string, string> = new Map(), registered: ReadonlyMap<string, string> = new Map()): void {
  const missingCommits = [...new Set(unresolved.filter(item => item.reason === "source-history-missing")
    .map(item => item.reference.source_ref))];
  if (missingCommits.length) {
    const why = missingCommits.map(source => fetchFailures.get(registered.get(source) ?? "")).filter(Boolean);
    throw new TypeError(`The registered commit of ${missingCommits.join(", ")} is not in its source checkout${network ? " and could not be fetched" : ""}`
      + `${why.length ? ` (${why.join("; ")})` : ""}. ` +
      "Check that the registered commit SHA exists in the remote repository. " + (network
        ? "If it does, fetch and check out the registered commit in the source checkout (see context source list --format json), then rerun context update --pending --format json."
        : "context update --pending fetches it; an explicit update reads only what the checkout has, so fetch and check out the commit first, then rerun this update."));
  }
  const contentMissing = [...new Set(unresolved.filter(item => item.reason === "source-content-missing")
    .map(item => item.reference.source_ref))];
  if (contentMissing.length) {
    const facts = contentMissing.map(source => {
      const result = prepared.find(item => item.source_ref === source);
      const count = unresolved.filter(item => item.reason === "source-content-missing" && item.reference.source_ref === source)
        .map(item => item.reference.locator.path).filter((path, index, all) => all.indexOf(path) === index).length;
      return `${source}${result ? ` at ${result.commit.slice(0, 12)}` : ""}: ${count} cited file(s) exist in the commit but their contents are not downloaded` +
        (result?.reason ? ` (download failed: ${result.reason})` : "");
    });
    throw new TypeError(`${facts.join("; ")}. Make these contents available in the source checkout as suits this environment, then rerun ` +
      (network ? "context update --pending --format json." : "this update (an explicit update does not download; context update --pending does)."));
  }
}

type SkippedSource = { source_ref: string; reason_code: string; reason: string };
/** Remote source modes decide each scope's repository once; `pending` may prepare its commit on Sourcegraph. */
async function decideUpdateSourceAccess(projectRoot: string, scopes: ReadonlyArray<{ source_ref: string }>, pending: boolean) {
  const skipped: SkippedSource[] = [];
  const remoteSources = new Set<string>();
  // Command output names how each repository was read, and what was left out.
  const report = () => {
    if (sourceMode() === "local") return {};
    const authorization = recordedSourceAuthorization();
    return { source_access: recordedSourceAccess(), ...(skipped.length ? { skipped_sources: skipped } : {}),
      ...(authorization ? { source_authorization: authorization } : {}) };
  };
  if (sourceMode() === "local") return { skipped, remoteSources, report };
  const sources = await loadSourcesRegistry({ rootDir: projectRoot });
  for (const sourceRef of new Set(scopes.map(scope => scope.source_ref).filter(source => source.startsWith("repo:")))) {
    const name = sourceRef.slice("repo:".length);
    const entry = sources.repos.find(item => item.id === name || item.name === name);
    if (!entry) continue;
    const access = await repositoryAccess(projectRoot, sourceRef, entry, pending ? { prepare: {} } : {});
    if (access.access === "remote") remoteSources.add(sourceRef);
    if (access.access === "skipped") skipped.push({ source_ref: sourceRef, reason_code: access.reason_code, reason: access.reason });
  }
  return { skipped, remoteSources, report };
}

/** `pending` processes registered repository commits that moved past their
 * processed versions. Only pages with changed or unconfirmed citations become
 * candidates; the scope decision (additions, shared dependencies) is still
 * required before the new version settles, and moved citations relocate then. */
export async function beginKnowledgeUpdate(projectRoot: string, value: unknown, options: { pending?: boolean } = {}) {
  return withProjectWriteLock(projectRoot, "begin-knowledge-update", async () => {
    await ensureRepoContentLinks(projectRoot);
    const { readTaskRollback } = await import("./taskRollback.js");
    if (await readTaskRollback(projectRoot) || await readApprovedRevision(projectRoot) || await readKnowledgeUpdate(projectRoot) || await readProductionStage(projectRoot) || (await readCandidateRecords(projectRoot)).length > 0) {
      throw new TypeError("Finish or explicitly roll back the active task before starting an independent source update.");
    }
    let pendingIssues: Awaited<ReturnType<typeof inspectPendingSourceUpdates>>["issues"] = [];
    let input: z.infer<typeof knowledgeUpdateInputSchema>;
    if (options.pending) {
      const pending = await inspectPendingSourceUpdates(projectRoot);
      if (pending.state === "unknown") return { outcome: "unknown" as const, diagnostics: pending.issues,
        pending_scopes: pending.scopes, next_action: { command: "context update --schema --format json" } };
      if (pending.scopes.length === 0) return { outcome: "current" as const,
        missing_resources: await readMissingLarkResources(projectRoot), next_action: { command: "context status --format json" } };
      pendingIssues = pending.issues;
      input = { scopes: pending.scopes };
    } else input = knowledgeUpdateInputSchema.parse(value);
    // Remote source modes decide each repository once, before any read. A repository
    // Sourcegraph cannot serve in remote mode is left out and keeps its processed version.
    const { skipped, remoteSources, report } = await decideUpdateSourceAccess(projectRoot, input.scopes, options.pending === true);
    input = { ...input, scopes: input.scopes.filter(scope => !skipped.some(item => item.source_ref === scope.source_ref)) };
    if (!input.scopes.length) {
      return { outcome: "sources-skipped" as const, ...report(),
        next_action: recordedSourceAuthorization()?.next_action ?? { command: "context status --format json" } };
    }
    await beginFormatOnlyUpdate(projectRoot);
    const versions = new Map<string, Promise<string>>();
    const scopes = await captureProcessedScopes(projectRoot, await Promise.all(input.scopes.map(async (scope) => {
      if (scope.processed_version !== undefined) return { ...scope, processed_version: scope.processed_version };
      if (!versions.has(scope.source_ref)) versions.set(scope.source_ref, currentScopeSourceVersion(projectRoot, scope.source_ref));
      return { ...scope, processed_version: await versions.get(scope.source_ref)! };
    })));
    const structure = await readKnowledgeStructure(projectRoot);
    if (!structure.parsed) throw new TypeError("Close the existing knowledge before checking source updates");
    const settled = readProcessedScopes(structure.parsed);
    const articles = validateArticleStructureEntries(structure.parsed.articles ?? []);
    const cited = articles.filter(article => article.sections.some(section => section.references.some(reference =>
      scopes.some(scope => repoContentScopeMatches(scope.source_ref, reference.source_ref)))));
    const citedPaths = (sourceRef: string, from: readonly ArticleStructureEntry[]) => [...new Set(from.flatMap(article =>
      article.sections.flatMap(section => section.references.filter(reference => reference.source_ref === sourceRef)
        .map(reference => reference.locator.path))))];
    const repoScopes = [...new Set(scopes.map(scope => scope.source_ref).filter(source => source.startsWith("repo:")))];
    // Uncited changes compare the processed commit with the new one.
    const comparisons = repoScopes.flatMap(source => {
      const scope = scopes.find(item => item.source_ref === source);
      const from = scope ? processedVersionForScope(settled, scope) : undefined;
      return scope && typeof from === "string"
        ? [{ source_ref: source, from, to: scope.processed_version, cited: new Set(citedPaths(source, articles)) }] : [];
    });
    // `update --pending` uses the network once, before any read: the new and processed
    // commits (one shared attempt each), then the cited files' contents that a partial
    // clone lacks. An explicit update reads the commits the checkouts have; only a partial
    // clone downloads the processed commit's cited contents for history below.
    const network = options.pending === true;
    let prepared: Awaited<ReturnType<typeof prepareRepositoryContents>> = [];
    let fetchFailures = new Map<string, string>();
    // Sourcegraph serves remote sources; only checkouts are fetched and filled.
    const localRepoScopes = repoScopes.filter(source => !remoteSources.has(source));
    if (network) {
      fetchFailures = await fetchSourceCommits(projectRoot, [...localRepoScopes.map(source_ref => ({ source_ref })),
        ...comparisons.filter(item => !remoteSources.has(item.source_ref)).map(item => ({ source_ref: item.source_ref, commit: item.from }))]);
      prepared = await prepareRepositoryContents(projectRoot, localRepoScopes.map(source => ({ source_ref: source, paths: citedPaths(source, cited) })));
    }
    const inspected = await inspectSettledReferences(projectRoot, cited, scopes.map(scope => scope.source_ref), settled);
    stopOnUnreadableSources(inspected.unresolved, prepared, network, fetchFailures,
      new Map(scopes.map(scope => [scope.source_ref, scope.processed_version])));
    // History is optional evidence: prepare old contents only for citations that need it,
    // and continue without it when it cannot be downloaded. An explicit update fills only
    // partial clones, which fetch missing objects anyway; full clones stay offline.
    await prepareRepositoryContents(projectRoot, localRepoScopes.flatMap(source => {
      const scope = scopes.find(item => item.source_ref === source);
      const previous = scope ? processedVersionForScope(settled, scope) : undefined;
      const paths = [...new Set(inspected.unresolved.filter(item => item.reference.source_ref === source && item.state !== "unavailable")
        .map(item => item.reference.locator.path))];
      return typeof previous === "string" && paths.length ? [{ source_ref: source, commit: previous, paths }] : [];
    }), { partialOnly: !network }).catch(() => []);
    const changedPaths = new Set(inspected.unresolved.map(item => item.path));
    const candidates = await Promise.all(cited.filter(article => changedPaths.has(article.path) || article.sections.some(section => section.references.some(reference => reference.source_ref.startsWith("repo-content:"))))
      .map(async article => {
        const title = parseFrontmatterLoose(await targetBytes(projectRoot, article.path)).title;
        return { path: article.path, title: typeof title === "string" ? title : article.path,
          view_ref: article.article_id,
          source_refs: [...new Set(article.sections.flatMap(section => section.references.map(reference => reference.source_ref)))] };
      }));
    // Pending updates ask only about changed citations, but the scope review may
    // still revise any existing page that cites these sources.
    const scopePages = cited.map(article => article.path).filter(path => !candidates.some(candidate => candidate.path === path));
    const registry = await readProductionRequirements(projectRoot);
    const repoReferences = articles.flatMap(article =>
      article.sections.flatMap(section => section.references.filter(ref => ref.source_ref.startsWith("repo-content:") &&
        scopes.some(scope => repoContentScopeMatches(scope.source_ref, ref.source_ref)))
        .map(reference => ({ article: article.path, section: section.id, reference }))));
    const impact = repoReferences.length ? await repoContentImpactReader(projectRoot) : undefined;
    const repoContent = scopes.some(scope => scope.source_ref.startsWith("repo-content:")) ? {
      entries: await inspectRepoContentChanges(projectRoot),
      impacts: await Promise.all(repoReferences.map(async item => ({ ...item, impact: await impact!(item.reference) }))),
    } : undefined;
    const requirementIds = new Set(scopes.map((scope) => scope.requirement_ref));
    const requirements = registry.requirements.filter((requirement) => requirementIds.has(requirement.id));
    const allScopes = [...new Set(articles.flatMap(article => article.sections.flatMap(section => section.references.map(reference => reference.source_ref))))];
    const outsideScopes = allScopes.filter(source => !scopes.some(scope => repoContentScopeMatches(scope.source_ref, source)));
    const outside = outsideScopes.length ? await inspectSettledReferences(projectRoot, articles, outsideScopes, settled, { advisory: true }) : undefined;
    // A source remote mode could not read, in scope or not, is reported in skipped_sources only,
    // never offered as a scope to add.
    const unread = recordedSourceAccess().filter(item => item.access === "skipped" && outsideScopes.includes(item.source_ref)
      && !skipped.some(entry => entry.source_ref === item.source_ref));
    skipped.push(...unread.map(item => ({ source_ref: item.source_ref, reason_code: item.reason_code ?? "skipped", reason: item.reason ?? "" })));
    const outsideReferences = outside?.observations.filter(item => item.state !== "current"
      && !skipped.some(entry => entry.source_ref === item.reference.source_ref)) ?? [];
    // Status reports every missing resource; the update lists only those of its own sources.
    const missingResources = (await readMissingLarkResources(projectRoot))
      .filter(item => scopes.some(scope => repoContentScopeMatches(scope.source_ref, item.source)));
    const unavailable = new Set(inspected.unresolved.filter(item => item.state === "unavailable").map(item => item.path));
    const groups = { automatic: scopePages, needs_decision: candidates.filter(item => !unavailable.has(item.path)).map(item => item.path),
      unavailable: [...unavailable].sort() };
    // Changes no approved page cites can still be new knowledge; list them for the scope decision.
    const uncited = await uncitedRepositoryChanges(projectRoot, comparisons).catch(() => []);
    const payload = { protocol: "context.source-update/v1" as const, scopes, requirements, candidates,
      ...(uncited.length ? { uncited_changes: uncited } : {}),
      reference_evidence: await collectReferenceEvidence(projectRoot, inspected.unresolved.map(item => item.reference), settled,
        cited.flatMap(article => article.sections.flatMap(section => section.references.map(reference => ({ source_ref: reference.source_ref,
          path: reference.locator.path, start_line: reference.locator.start_line, end_line: reference.locator.end_line }))))),
      format_only_proposals: await proposeFormatOnlyReferences(projectRoot, cited, scopes, settled),
      reference_groups: groups,
      ...(missingResources.length ? { missing_resources: missingResources } : {}),
      ...(outsideReferences.length ? { outside_scope: outsideScopeEntries(outsideReferences),
        expand_scope: { command: "context update --schema --format json", source_refs: [...new Set(outsideReferences.map(item => item.reference.source_ref))] } } : {}),
      ...(repoContent === undefined ? {} : { repo_content: repoContent }),
      ...(scopePages.length === 0 ? {} : { scope_pages: scopePages }),
      ...(inspected.unresolved.length === 0 ? {} : { changed_references: inspected.unresolved.map(item => ({ path: item.path,
        section_id: item.section_id, state: item.state, source_ref: item.reference.source_ref, locator: item.reference.locator,
        evidence_ref: referenceEvidenceKey(item.reference), ...(item.reason ? { reason: item.reason } : {}) })) }),
      previous_versions: scopes.map((scope) => processedVersionForScope(settled, scope) ?? null),
      ...(input.changes === undefined ? {} : { changes: input.changes }), ...(input.more_batches ? { more_batches: true as const } : {}) };
    const request = updateSchema.parse({ ...payload, revision: indexerProtocolDigest(payload) });
    await recordFormatOnlyRelocations(projectRoot, await migrateUnchangedScopeReferences(projectRoot, scopes.map(scope => scope.source_ref)));
    await atomicWriteFile(join(projectRoot, await revisionStoragePath(projectRoot)), `${JSON.stringify(request)}\n`);
    // The request is written: a later failure must not invite a retry of it.
    markSubmissionState("committed");
    // Only a started update changes the deferral: until the last batch of a refresh,
    // every revision leaves the version to it.
    await setVersionDeferral(projectRoot, input.more_batches === true);
    return { outcome: "update-prepared", revision: request.revision, ...(pendingIssues.length ? { diagnostics: pendingIssues } : {}),
      ...report(),
      next_action: { command: "context status --format json" } };
  });
}

function outsideScopeEntries(references: ReadonlyArray<{ path: string; section_id: string; state: string; reason?: string | undefined; reference: { source_ref: string } }>) {
  const unavailable = new Map<string, { source_ref: string; state: "unavailable"; citations: number; reason?: string }>();
  const entries: Array<Record<string, unknown>> = [];
  for (const item of references) {
    const source_ref = item.reference.source_ref;
    if (item.state !== "unavailable") {
      entries.push({ path: item.path, section_id: item.section_id, source_ref, state: item.state, ...(item.reason ? { reason: item.reason } : {}) });
      continue;
    }
    const entry = unavailable.get(source_ref);
    if (entry) entry.citations += 1;
    else unavailable.set(source_ref, { source_ref, state: "unavailable", citations: 1, ...(item.reason ? { reason: item.reason } : {}) });
  }
  return [...unavailable.values(), ...entries];
}

/** A receipt for decisions already accepted, not a gate: kept pages whose cited
 * text changed or cannot be confirmed retain their previous citations, except
 * repository content, which settlement still re-signs to the current text. */
async function keptReferenceWarnings(projectRoot: string,
  decisions: ReadonlyArray<{ path: string; instruction?: string | undefined }>, scopes: readonly string[]) {
  const kept = new Set(decisions.filter((decision) => !decision.instruction?.trim()).map((decision) => decision.path));
  if (kept.size === 0) return {};
  const structure = await readKnowledgeStructure(projectRoot);
  const articles = validateArticleStructureEntries(structure.parsed?.articles ?? []).filter((article) => kept.has(article.path));
  const { unresolved } = await inspectSettledReferences(projectRoot, articles, scopes, readProcessedScopes(structure.parsed));
  const repoScopes = scopes.filter((scope) => scope.startsWith("repo-content:"));
  const repoReferences = articles.flatMap((article) => article.sections.flatMap((section) => section.references
    .filter((reference) => reference.source_ref.startsWith("repo-content:") && repoScopes.some((scope) => repoContentScopeMatches(scope, reference.source_ref)))
    .map((reference) => ({ path: article.path, section_id: section.id, reference }))));
  const impact = repoReferences.length ? await repoContentImpactReader(projectRoot) : undefined;
  const resigned = (await Promise.all(repoReferences.map(async (item) => {
    const { state } = await impact!(item.reference);
    return state === "changed" ? { ...item, state: "changed" as const }
      : state === "unavailable" || state === "worktree" ? { ...item, state: "unavailable" as const } : undefined;
  }))).filter((item) => item !== undefined);
  if (unresolved.length === 0 && resigned.length === 0) return {};
  return {
    reference_warnings: [...unresolved, ...resigned].map((item) => ({ path: item.path, section_id: item.section_id, state: item.state,
      source_ref: item.reference.source_ref, locator: item.reference.locator })),
    reference_warning_instruction: [
      "These pages were kept unchanged as decided.",
      ...(unresolved.length ? ["Their listed citations changed or could not be confirmed against the updated source and keep their previous locations."] : []),
      ...(resigned.length ? ["Listed repo-content citations changed or could not be confirmed; settlement still re-signs them to the current repository text, so verify will not report them later."] : []),
      "The decision cannot be resubmitted; after the current update queue finishes, run context revise <path> --instruction <correction> for each page that needs a correction.",
    ].join(" "),
  };
}

export async function completeKnowledgeUpdate(input: { projectRoot: string; revision: string;
  decisions: Array<{ path: string; instruction?: string | undefined; supporting_sources?: string[] | undefined }>; scope_summary: string; new_topics: NewKnowledgePage[]; structure_approved?: boolean;
  format_only?: Array<{ source_ref: string; reason: string }> | undefined }) {
  return withProjectWriteLock(input.projectRoot, "resolve-knowledge-update", async () => {
    const request = await readKnowledgeUpdate(input.projectRoot);
    if (!request || request.revision !== input.revision) throw new TypeError("Source update revision is stale; refresh context status --format json");
    if (request.refresh_sources) throw new TypeError("Import adjusted source inputs, then run context task adjust with refresh: true before deciding pages.");
    const registry = await readProductionRequirements(input.projectRoot);
    const ids = new Set(request.scopes.map((scope) => scope.requirement_ref));
    if (indexerProtocolDigest(registry.requirements.filter((requirement) => ids.has(requirement.id))) !== indexerProtocolDigest(request.requirements)) {
      throw new TypeError("The confirmed purpose or scope changed. Refresh the source update before deciding its pages; no baseline was advanced.");
    }
    for (const page of input.new_topics) {
      newKnowledgePageTarget(page);
      if (page.source_refs.some((ref) => !request.scopes.some((scope) => repoContentScopeMatches(scope.source_ref, ref) || ref.startsWith(`${scope.source_ref}/`)))) {
        throw new SubmissionInputError(`New topic ${page.path} references material outside the confirmed update scope; allowed sources: ${request.scopes.map((scope) => scope.source_ref).join(", ")}`,
          ["new_topics", input.new_topics.indexOf(page), "source_refs"]);
      }
    }
    for (const [index, decision] of input.decisions.entries()) {
      if (decision.supporting_sources && (!decision.instruction || decision.supporting_sources.some((ref) =>
        !request.scopes.some((scope) => repoContentScopeMatches(scope.source_ref, ref))))) {
        throw new SubmissionInputError(`Supporting sources for ${decision.path} must belong to the confirmed update and accompany a concrete revision instruction`,
          ["decisions", index, "supporting_sources"]);
      }
    }
    const paths = [...input.decisions.map((decision) => decision.path), ...input.new_topics.map((page) => page.path)];
    const repeated = [...new Set(paths.filter((path, index) => paths.indexOf(path) !== index))];
    if (repeated.length) throw new SubmissionInputError(`Update page paths must be unique; repeated: ${repeated.join(", ")}`, ["decisions"]);
    const candidates = new Set(request.candidates.map((candidate) => candidate.path));
    const missing = [...candidates].filter((path) => !input.decisions.some((decision) => decision.path === path));
    const scopePages = new Set(request.scope_pages ?? []);
    const unknown = input.decisions.map((decision) => decision.path).filter((path) => !candidates.has(path) && !scopePages.has(path));
    if (missing.length || unknown.length) {
      throw new SubmissionInputError([
        "Decide each source-bound candidate once; an omitted page is not a no-change decision. List a candidate with only its path to keep it unchanged.",
        ...(missing.length ? [`Missing: ${missing.join(", ")}.`] : []),
        ...(unknown.length ? [`Not candidates or scope pages (use new_topics for new pages): ${unknown.join(", ")}.`] : []),
      ].join(" "), ["decisions"]);
    }
    await captureProcessedScopes(input.projectRoot, request.scopes);
    const formatOnly = input.format_only ?? [];
    const formattedPages = new Set((request.format_only_proposals ?? []).filter(proposal => formatOnly.some(decision => decision.source_ref === proposal.source_ref))
      .flatMap(proposal => proposal.changes.map(change => change.article)));
    if (input.decisions.some(decision => formattedPages.has(decision.path) && decision.instruction)) throw new TypeError("A format-only document decision cannot also revise its affected article; choose normal revision for this update.");
    const revisions: Array<{ path: string; instruction: string; create?: NewKnowledgePage; supporting_sources?: string[] | undefined }> = input.decisions.filter((decision): decision is { path: string; instruction: string } =>
      typeof decision.instruction === "string" && decision.instruction.trim().length > 0);
    revisions.push(...input.new_topics.map((page) => ({ path: page.path, instruction: page.instruction, create: page })));
    if (input.new_topics.length && !input.structure_approved) {
      const { revision: _revision, ...rest } = request;
      void _revision;
      const payload = { ...rest, structure_proposal: { decisions: input.decisions, scope_summary: input.scope_summary, new_topics: input.new_topics, ...(input.format_only ? { format_only: input.format_only } : {}) } };
      await atomicWriteFile(join(input.projectRoot, await revisionStoragePath(input.projectRoot)), `${JSON.stringify({ ...payload, revision: indexerProtocolDigest(payload) })}\n`);
      markSubmissionState("committed");
      return { outcome: "structure-review-required" as const };
    }
    const [first, ...remaining] = revisions;
    await applyFormatOnlyReferences(input.projectRoot, request.format_only_proposals ?? [], formatOnly, request.scopes);
    const receipt = await keptReferenceWarnings(input.projectRoot, input.decisions, request.scopes.map(scope => scope.source_ref));
    if (!first) {
      await commitProcessedScopes(input.projectRoot, request.scopes);
      markSubmissionState("committed");
      const versionExempt = await settleFormatOnlyUpdate(input.projectRoot);
      const { clearCompletedLifecycle } = await import("./lifecycleCleanup.js");
      await clearCompletedLifecycle(input.projectRoot);
      return { outcome: "unchanged" as const, ...receipt, ...(formatOnly.length ? { format_only: formatOnly, version_exempt: versionExempt } : {}) };
    }
    await prepareApprovedRevision({ projectRoot: input.projectRoot, replace_current: true, selector: first.path,
      instruction: first.instruction, pending_targets: remaining, processed_scopes: request.scopes, requirements: request.requirements,
      version_deferred: request.more_batches === true,
      ...(first.supporting_sources === undefined ? {} : { supporting_sources: first.supporting_sources }),
      ...(first.create === undefined ? {} : { create: first.create }) });
    // Maintenance queued while the update was inspected joins its page batch.
    const { drainQueuedMaintenance } = await import("./knowledgeMaintenance.js");
    const joined = await drainQueuedMaintenance(input.projectRoot);
    return { outcome: "revisions-prepared" as const, page_count: revisions.length, ...receipt,
      ...(joined.length ? { joined_maintenance: joined } : {}),
      ...(formatOnly.length ? { format_only: formatOnly, version_exempt: false } : {}) };
  });
}


export async function completeUpdateStructureReview(input: { projectRoot: string; revision: string;
  decision: "approved" | "exclude-obsolete" | "request-adjustment"; feedback?: string }) {
  return withProjectWriteLock(input.projectRoot, "review-update-structure", async () => {
    const request = await readKnowledgeUpdate(input.projectRoot);
    if (!request?.structure_proposal || request.revision !== input.revision) throw new TypeError("Update structure review is stale");
    if (input.decision === "approved") return completeKnowledgeUpdate({ ...input, ...request.structure_proposal, structure_approved: true });
    if (input.decision !== "request-adjustment" || !input.feedback) throw new TypeError("Review the proposed new paths: approve or request adjustment with feedback.");
    const { revision: _revision, structure_proposal: _proposal, ...rest } = request;
    void _revision; void _proposal;
    const payload = { ...rest, changes: `${rest.changes ?? ""}\nStructure feedback: ${input.feedback}` };
    await atomicWriteFile(join(input.projectRoot, await revisionStoragePath(input.projectRoot)), `${JSON.stringify({ ...payload, revision: indexerProtocolDigest(payload) })}\n`);
    markSubmissionState("committed");
    return { outcome: "structure-adjustment-required" as const };
  });
}
