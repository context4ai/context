import { resolveSiteTheme } from "./siteTheme.js";
import { repoContentPages, repoContentFingerprint, repoContentNavigation, writeRepoContentPages } from "./repoContentPages.js";
import { importsPages, importsFingerprint } from "./importsPages.js";
import { readPackageSiteUrl } from "./packageSiteAddress.js";
import { readKnowledgeMap } from "./knowledgeMap.js";
import { readApprovedMarkdownFiles } from "./approvedFileRead.js";
import { dispatchProductionStage, productionCapabilitiesSchema } from "./productionStage.js";
import { readProductionStage } from "./productionStageStore.js";
import { assertProductionDeliveryReady, finishProductionDelivery } from "./productionDelivery.js";
import { withProjectWriteLock } from "./writeLock.js";
import { LEGACY_QUERY_SKILL, QUERY_SKILL, migrateLegacyQuerySkills, refreshSharedQuerySkills } from "./packageQuerySkillMigration.js";
import { assertDistinctPackageOutputs, packageOutputDirs, packageSiteOutputDir } from "./packageOutputPaths.js";
import { buildLlmsDocuments, writeLlmsDocuments, llmsArticles, PACKAGE_LLMS_VERSION } from "./packageLlms.js";
import { writePackageSite, PACKAGE_SITE_VERSION } from "./packageSite.js";
import { readSiteExtensions } from "./packageSiteExtensions.js";
import { workspaceVersionFingerprint, writePackageVersion } from "./workspaceBuildVersion.js";
import { PACKAGE_READER_MARKDOWN_VERSION } from "./packageRenderCache.js";
import { writePackageKnowledgeMap } from "./packageKnowledgeMap.js";
import { inspectPackageMarkdownDirectory } from "./packageMarkdownAnchors.js";
import { withStagedPackageOutput } from "./packageBuildStage.js";
import { completeRevisionDelivery, readRevisionDelivery } from "./revisionDelivery.js";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { validateArticleStructureEntries, loadSourcesRegistry, type PackageDefinition } from "@c4a/context";
import { siteArticleSources } from "./packageSiteSources.js";
import { parse as parseYaml } from "yaml";
import { ErrorCategory } from "../lib/cliFeedback.js";
import { ContextError } from "../lib/errors.js";
import {
  flushQueuedContextRuntimeEvents,
  queueContextRuntimeEvent,
  runtimeEventPendingAgentHint,
  type RuntimeEventPendingAgentHint,
} from "../runtimeEvents.js";
import { ExitCode } from "../types/exitCode.js";
import {
  packageBuildInventory,
  packageScopedKnowledgeStructure,
  readKnowledgeStructure,
  writePackageBuildInventory,
  type KnowledgeStructureInfo,
} from "./packageBuildInventory.js";
import {
  validatePackageIndexLinks,
  writeKnowledgeDirectoryIndexes,
  type ApprovedKnowledgeFile,
} from "./packageIndexes.js";
import { packageNavigation } from "./packageNavigation.js";
import {
  formatProjectBuildResult,
  knowledgeOutputGroups,
  packageBuildChanges,
  packageOutputFingerprint,
  packageOutputSnapshot,
  packageOutputFileCount,
  walkPackageFiles,
  parsePackageLinkWarnings,
  type PackageBuildLinkWarning,
  type PackageBuildSummary,
  type PackageOutputFile,
} from "./packageBuildReceipt.js";
import { inspectPackageRules } from "./packageRulesSize.js";
import {
  appendLlmsKnowledge,
  approvedKnowledgeTimestamp,
  packageKnowledgeBundle,
  packageTemplateVars,
  prepareSelectedPackageKnowledge,
  selectPackageKnowledge,
  writeRenderedPackageTemplate,
  writeSelectedPackageKnowledge,
} from "./packageBuildContent.js";
import { validatePackageRenderPlan, validatePackageTemplateContract } from "./packageTemplateGuard.js";
import { projectPackageKnowledgeAssets, type PackageAssetFile } from "./packageAssets.js";
import { resolvePackageImageProcessor } from "./packageAssetOptimization.js";
import {
  packageAssetDeliveryFingerprintInput,
  type PackageAssetDeliverySummary,
} from "./packageAssetDelivery.js";
import {
  assertSafeRenderedPath,
  isSafeRelativePath,
  packageKind,
  type TemplateFile,
} from "./packageTemplateUtils.js";
import { readProjectCloseStatus } from "./close.js";
import { verifyProjectWorkspace } from "./verify.js";
import type { ProjectVerifyResult } from "./verifyTypes.js";
import { findContextProjectRoot, loadContextProjectModule } from "./workspace.js";
import {
  inspectPackageTemplateReviews,
  PACKAGE_TEMPLATE_REVIEW_FILE,
} from "./packageTemplateReview.js";
import { isApprovedKnowledgeMarkdownPath } from "./knowledgeFileClassification.js";
import { siteTranslationFingerprint } from "./siteTranslation.js";
import {
  hydrateApprovedKnowledgeMarkdown,
  readApprovedKnowledgeMetadataIndex,
} from "./approvedKnowledgeMetadata.js";

export interface ProjectBuildResult {
  projectRoot: string;
  packages: PackageBuildSummary[];
  agent_hints: PackageBuildAgentHint[];
}

export type PackageBuildAgentHint = RuntimeEventPendingAgentHint | {
  reason_code: "package-query-skill-migrated" | "package-query-skill-refreshed";
  severity: "info";
  package_name: string;
  template_path: string;
  message: string;
} | {
  reason_code: "website-deployment-ready";
  severity: "info";
  package_name: string;
  site_dir: string;
  message: string;
};

export interface PackageFreshness {
  name: string;
  kind: "kb" | "llms";
  state: "missing" | "ready" | "stale";
  inputFiles: number;
  outputFiles: number;
  assetDelivery?: PackageAssetDeliverySummary;
}

interface PackageBuildManifest {
  builderProtocol: string;
  fingerprint: string;
  outputFingerprint: string;
  outputFiles: number;
  outputs: PackageOutputFile[];
  assetDelivery?: PackageAssetDeliverySummary;
  linkWarnings: PackageBuildLinkWarning[];
}

const PACKAGE_FINGERPRINT_ROOT = join(".tmp", "context-runtime", "packages");
const PACKAGE_BUILDER_PROTOCOL_VERSION = "v23-sibling-site-output";

function packageAssetDeliverySummary(value: unknown): PackageAssetDeliverySummary | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as Partial<PackageAssetDeliverySummary>;
  if ((candidate.state !== "bundled" && candidate.state !== "git-raw" && candidate.state !== "omitted") ||
    typeof candidate.sourceFiles !== "number" || typeof candidate.sourceBytes !== "number" ||
    typeof candidate.outputFiles !== "number" || typeof candidate.outputBytes !== "number") return undefined;
  return candidate as PackageAssetDeliverySummary;
}

function assertPackageOutputDir(pkg: PackageDefinition): void {
  const expected = `dist/${pkg.name}`;
  if (pkg.outDir !== expected || !isSafeRelativePath(pkg.outDir)) {
    throw new ContextError(ExitCode.WorkspaceStateError, `package output directory is invalid: ${pkg.name}`, {
      category: ErrorCategory.SchemaInvalid,
      packageName: pkg.name,
      outDir: pkg.outDir,
      expected,
    });
  }
}

function packageFingerprintPath(projectRoot: string, pkg: PackageDefinition): string {
  assertSafeRenderedPath(`${pkg.name}.json`, "package fingerprint path");
  return join(projectRoot, PACKAGE_FINGERPRINT_ROOT, `${pkg.name}.json`);
}

export async function listApprovedKnowledge(projectRoot: string): Promise<ApprovedKnowledgeFile[]> {
  const metadata = await readApprovedKnowledgeMetadataIndex(projectRoot);
  const articles = new Map(validateArticleStructureEntries(metadata.structure?.articles ?? []).map(article => [article.path, article]));
  const files = await readApprovedMarkdownFiles(projectRoot);
  const knowledge = await Promise.all(files
    .filter((file) => isApprovedKnowledgeMarkdownPath(file.relPath) && !file.relPath.startsWith("assets/"))
    .map(async (file) => ({
      ...file,
      article: articles.get(file.relPath),
      content: hydrateApprovedKnowledgeMarkdown({
        content: file.content,
        relPath: file.relPath,
        metadata,
      }),
    })));
  return knowledge.filter((file) => !isDeprecatedKnowledge(file.content));
}

function isDeprecatedKnowledge(content: string): boolean {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(content);
  if (match?.[1] === undefined) return false;
  try {
    const frontmatter = parseYaml(match[1]) as unknown;
    return frontmatter !== null &&
      typeof frontmatter === "object" &&
      !Array.isArray(frontmatter) &&
      (frontmatter as Record<string, unknown>).deprecated === true;
  } catch {
    return false;
  }
}

async function listTemplateFiles(projectRoot: string, templatePath: string): Promise<TemplateFile[]> {
  assertSafeRenderedPath(templatePath, "package template path");
  const templateRoot = resolve(projectRoot, templatePath);
  if (!existsSync(templateRoot)) {
    throw new ContextError(ExitCode.WorkspaceStateError, `package template path is missing: ${templatePath}`, {
      category: ErrorCategory.WorkspaceStateInvalid,
      path: templatePath,
      next: "Create the package template directory or update src/index.ts.",
    });
  }
  const files = await walkPackageFiles(templateRoot);
  return Promise.all(files.filter((file) =>
    file.relPath.split("/").at(-1) !== PACKAGE_TEMPLATE_REVIEW_FILE
  ).map(async (file) => ({
    ...file,
    content: await readFile(file.absPath, "utf8"),
  })));
}

function stableHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function packageInputFingerprint(input: {
  projectRoot: string;
  pkg: PackageDefinition;
  selected: readonly ApprovedKnowledgeFile[];
  structure: KnowledgeStructureInfo;
  templateFiles: readonly TemplateFile[];
}): Promise<string> {
  const projectedAssets = await Promise.all(input.selected.map((file) =>
    projectPackageKnowledgeAssets({
      projectRoot: input.projectRoot,
      pkg: input.pkg,
      file,
      content: file.content,
    })
  ));
  const assets = new Map<string, string>();
  const assetFiles = new Map<string, PackageAssetFile>();
  for (const projection of projectedAssets) {
    for (const asset of projection.assets) {
      assets.set(asset.packageRelPath, createHash("sha256").update(asset.bytes).digest("hex"));
      assetFiles.set(asset.packageRelPath, asset);
    }
  }
  const assetDelivery = input.pkg.kind === "package.kb"
    ? await packageAssetDeliveryFingerprintInput({
        projectRoot: input.projectRoot,
        assets: [...assetFiles.values()],
        ...(input.pkg.assets === undefined ? {} : { definition: input.pkg.assets }),
      })
    : null;
  const siteRegistry = await loadSourcesRegistry({ rootDir: input.projectRoot });
  const siteTheme = input.pkg.kind === "package.kb" && input.pkg.site ? await resolveSiteTheme(input.projectRoot, input.pkg.site.theme) : null;
  return stableHash({
    repoContent: await repoContentFingerprint(input.projectRoot, input.pkg),
    imports: await importsFingerprint(input.projectRoot, input.pkg, input.selected.map(file => file.content)),
    siteExtensions: input.pkg.kind === "package.kb" && input.pkg.site
      ? (await readSiteExtensions(input.projectRoot, input.pkg.site.extensions)).digest : null,
    siteTheme,
    siteTranslations: await siteTranslationFingerprint(input.projectRoot, input.pkg),
    siteSources: siteRegistry ? input.selected.map(file => siteArticleSources(file.article, siteRegistry)) : null,
    builder: PACKAGE_BUILDER_PROTOCOL_VERSION,
    readerProjection: PACKAGE_READER_MARKDOWN_VERSION,
    package: {
      kind: input.pkg.kind,
      name: input.pkg.name,
      select: input.pkg.select ?? null,
      navigation: input.pkg.kind === "package.kb" ? packageNavigation(input.pkg) : null,
      // Only present when declared, so packages without `rules` keep their earlier fingerprint.
      ...(input.pkg.kind === "package.kb" && input.pkg.rules !== undefined ? { rules: input.pkg.rules } : {}),
      assets: input.pkg.kind === "package.kb" ? input.pkg.assets ?? null : null,
      ...(input.pkg.kind === "package.kb" && input.pkg.site ? { site: { ...input.pkg.site, renderer: PACKAGE_SITE_VERSION } } : {}),
      template: input.pkg.template,
      outDir: input.pkg.outDir,
    },
    knowledgeMap: await readKnowledgeMap(input.projectRoot) ?? null,
    workspaceVersion: await workspaceVersionFingerprint(input.projectRoot),
    llmsRenderer: PACKAGE_LLMS_VERSION,
    knowledgeStructure: input.structure.parsed,
    knowledge: input.selected.map((file) => ({
      path: file.relPath,
      content: file.content,
    })),
    assets: [...assets].sort(([left], [right]) => left.localeCompare(right)),
    assetDelivery,
    template: input.templateFiles.map((file) => ({
      path: file.relPath,
      content: file.content,
    })),
  });
}

async function readPackageManifest(projectRoot: string, pkg: PackageDefinition): Promise<PackageBuildManifest | null> {
  const filePath = packageFingerprintPath(projectRoot, pkg);
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(await readFile(filePath, "utf8")) as unknown;
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      const candidate = parsed as {
        builder_protocol?: unknown;
        fingerprint?: unknown;
        output_fingerprint?: unknown;
        output_files?: unknown;
        outputs?: unknown;
        asset_delivery?: unknown;
        link_warnings?: unknown;
      };
      if (typeof candidate.builder_protocol === "string" &&
        typeof candidate.fingerprint === "string" &&
        typeof candidate.output_fingerprint === "string" &&
        typeof candidate.output_files === "number" &&
        Array.isArray(candidate.outputs)) {
        const outputs = candidate.outputs.filter((output): output is PackageOutputFile => {
          if (output === null || typeof output !== "object" || Array.isArray(output)) return false;
          const file = output as Partial<PackageOutputFile>;
          return typeof file.path === "string" &&
            typeof file.sha256 === "string" &&
            (file.kind === "knowledge-page" || file.kind === "index" || file.kind === "file") &&
            (file.group === undefined || typeof file.group === "string");
        });
        if (outputs.length !== candidate.outputs.length) return null;
        const assetDelivery = packageAssetDeliverySummary(candidate.asset_delivery);
        return {
          builderProtocol: candidate.builder_protocol,
          fingerprint: candidate.fingerprint,
          outputFingerprint: candidate.output_fingerprint,
          outputFiles: candidate.output_files,
          outputs,
          linkWarnings: parsePackageLinkWarnings(candidate.link_warnings),
          ...(assetDelivery === undefined ? {} : { assetDelivery }),
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function writePackageFingerprint(input: {
  projectRoot: string;
  pkg: PackageDefinition;
  fingerprint: string;
  outputFingerprint: string;
  outputFiles: number;
  outputs: readonly PackageOutputFile[];
  assetDelivery: PackageAssetDeliverySummary;
  linkWarnings: readonly PackageBuildLinkWarning[];
}): Promise<void> {
  const filePath = packageFingerprintPath(input.projectRoot, input.pkg);
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify({
    package: input.pkg.name,
    kind: packageKind(input.pkg),
    builder_protocol: PACKAGE_BUILDER_PROTOCOL_VERSION,
    fingerprint: input.fingerprint,
    output_fingerprint: input.outputFingerprint,
    output_files: input.outputFiles,
    outputs: input.outputs,
    asset_delivery: input.assetDelivery,
    link_warnings: input.linkWarnings,
    built_at: new Date().toISOString(),
  }, null, 2)}\n`, "utf8");
}

async function removeOrphanPackageDirs(projectRoot: string, packages: readonly PackageDefinition[]): Promise<void> {
  const distRoot = join(projectRoot, "dist");
  if (!existsSync(distRoot)) return;
  const declaredNames = new Set(packages.flatMap(pkg => packageOutputDirs(pkg).map(path => path.slice("dist/".length))));
  const entries = await readdir(distRoot, { withFileTypes: true });
  await Promise.all(entries
    .filter((entry) => entry.isDirectory() && !declaredNames.has(entry.name))
    .map((entry) => rm(join(distRoot, entry.name), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })));
}

export async function collectPackageFreshness(
  projectRoot: string,
  packages: readonly PackageDefinition[],
): Promise<PackageFreshness[]> {
  assertDistinctPackageOutputs(packages);
  const approved = await listApprovedKnowledge(projectRoot);
  return Promise.all(packages.map(async (pkg) => {
    assertPackageOutputDir(pkg);
    const selected = selectPackageKnowledge(approved, pkg);
    assertSafeRenderedPath(pkg.template.path, "package template path");
    const templateRoot = join(projectRoot, pkg.template.path);
    const templateExists = existsSync(templateRoot);
    if (!templateExists) {
      throw new ContextError(ExitCode.WorkspaceStateError, `package template path is missing: ${pkg.template.path}`, {
        category: ErrorCategory.WorkspaceStateInvalid,
        path: pkg.template.path,
        next: "Create the package template directory or update src/index.ts.",
      });
    }
    const templateFiles = await listTemplateFiles(projectRoot, pkg.template.path);
    validatePackageTemplateContract(pkg, templateFiles);
    const bundle = await packageKnowledgeBundle(projectRoot, pkg, selected);
    const knowledgeTimestamp = approvedKnowledgeTimestamp(selected);
    const structure = packageScopedKnowledgeStructure({
      selected,
      structure: await readKnowledgeStructure(projectRoot),
    });
    const buildInventory = packageBuildInventory({
      pkg,
      selected,
      structure,
      verifyEvidenceStatus: null,
    });
    validatePackageRenderPlan({
      pkg,
      files: templateFiles,
      selected,
      vars: packageTemplateVars({
        pkg,
        bundle,
        knowledgeCount: selected.length,
        knowledgeTimestamp,
        selected,
        buildInventory,
        knowledgeStructure: structure.parsed,
      }),
    });
    const builtManifest = await readPackageManifest(projectRoot, pkg);
    const currentFingerprint = await packageInputFingerprint({
      projectRoot,
      pkg,
      selected,
      structure,
      templateFiles,
    });
    const inputIsCurrent = builtManifest !== null &&
      builtManifest.builderProtocol === PACKAGE_BUILDER_PROTOCOL_VERSION &&
      builtManifest.fingerprint === currentFingerprint;
    // Changed inputs already prove staleness. Keep counting the output, but
    // read its bytes only when they can affect the freshness result.
    const output = builtManifest !== null && !inputIsCurrent
      ? { files: await packageOutputFileCount(projectRoot, pkg), fingerprint: undefined }
      : await packageOutputFingerprint(projectRoot, pkg);
    if (builtManifest === null && output.files === 0) {
      return { name: pkg.name, kind: packageKind(pkg), state: "missing", inputFiles: selected.length, outputFiles: 0 };
    }
    if (inputIsCurrent && output.files > 0) {
      await validatePackageIndexLinks({ projectRoot, pkg });
    }
    const ready = inputIsCurrent && builtManifest !== null &&
      builtManifest.outputFingerprint === output.fingerprint &&
      builtManifest.outputFiles === output.files;
    return {
      name: pkg.name,
      kind: packageKind(pkg),
      state: ready ? "ready" : "stale",
      inputFiles: selected.length,
      outputFiles: output.files,
      ...(builtManifest?.assetDelivery === undefined
        ? {}
        : { assetDelivery: builtManifest.assetDelivery }),
    };
  }));
}

export async function buildProjectPackages(projectRoot: string, options: { delivery?: boolean } = {}): Promise<ProjectBuildResult> {
  return withProjectWriteLock(projectRoot, "build-packages", async () => {
    // A task rollback discards the current production stage with its delivery
    // selection; the rollback finish settles it, so build neither checks nor
    // finishes that stale selection.
    const { readTaskRollback } = await import("./taskRollback.js");
    const partial = options.delivery !== false && !!(await readProductionStage(projectRoot))?.delivery &&
      !await readTaskRollback(projectRoot);
    if (partial) await assertProductionDeliveryReady(projectRoot);
    const result = await buildProjectPackagesInternal(projectRoot, options);
    if (partial) await finishProductionDelivery(projectRoot);
    return result;
  });
}

async function buildProjectPackagesInternal(projectRoot: string, options: { delivery?: boolean }): Promise<ProjectBuildResult> {
  const loaded = await loadContextProjectModule(projectRoot);
  const packages = loaded.project.packages;
  assertDistinctPackageOutputs(packages);
  if (packages.length === 0) {
    throw new ContextError(ExitCode.UserError, "no packages are declared in src/index.ts", {
      category: ErrorCategory.UserInputInvalid,
      next: "Declare kbPackage() or llmsPackage() in src/index.ts, then rerun context build.",
    });
  }
  const approved = await listApprovedKnowledge(projectRoot);
  const querySkillMigrations = await migrateLegacyQuerySkills(projectRoot, packages);
  const querySkillRefreshes = await refreshSharedQuerySkills(projectRoot, packages);
  const templateReviews = await inspectPackageTemplateReviews(projectRoot, packages);
  const unresolvedTemplateReviews = templateReviews.filter((review) =>
    review.state === "review-required" || review.state === "invalid"
  );
  if (unresolvedTemplateReviews.length > 0) {
    throw new ContextError(
      ExitCode.WorkspaceStateError,
      "package template review is required before build",
      {
        category: ErrorCategory.WorkspaceStateInvalid,
        reason_code: "package/template-review-required",
        packages: unresolvedTemplateReviews,
        next: "Replace or edit the declared template files, or explicitly accept the unchanged generic default through the current Context workflow route.",
      },
    );
  }
  let verifyEvidenceStatus: ProjectVerifyResult["evidenceStatus"] | null = null;
  if (approved.length > 0) {
    const close = await readProjectCloseStatus(projectRoot);
    if (close.state !== "ready") {
      throw new ContextError(ExitCode.WorkspaceStateError, "package build requires deterministic close first", {
        category: ErrorCategory.WorkspaceStateInvalid,
        reason_code: "package/build-close-required",
        close_state: close.state,
        diagnostics: close.diagnostics,
        next: "Run context close --format json, then rerun context build.",
      });
    }
    // Publishing already approved bytes must not require a local source checkout.
    // Explicit verify and source updates still perform source-region observation.
    const verify = await verifyProjectWorkspace(projectRoot, { checkSourceRegions: false });
    verifyEvidenceStatus = verify.evidenceStatus;
    if (verify.evidenceStatus === "fail") {
      const errors = verify.issues.filter((issue) => issue.severity === "error").length;
      const warnings = verify.issues.length - errors;
      throw new ContextError(ExitCode.WorkspaceStateError, "package build requires verified evidence", {
        category: ErrorCategory.WorkspaceStateInvalid,
        reason_code: "package/build-verify-required",
        evidence_status: verify.evidenceStatus,
        summary: { errors, warnings },
        issues: verify.issues,
        next: "Run context verify --format json, fix evidence issues, then rerun context close --format json and context build.",
      });
    }
  }
  const summaries: PackageBuildSummary[] = [];
  const agentHints: PackageBuildAgentHint[] = [...querySkillMigrations.map((migration) => ({
    reason_code: "package-query-skill-migrated" as const,
    severity: "info" as const,
    package_name: migration.packageName,
    template_path: migration.templatePath,
    message: `Replaced the retired ${LEGACY_QUERY_SKILL} Skill with ${QUERY_SKILL} in the package template; package-specific search hints belong in others/context/search-guide.md.`,
  })), ...querySkillRefreshes.map((refresh) => ({
    reason_code: "package-query-skill-refreshed" as const,
    severity: "info" as const,
    package_name: refresh.packageName,
    template_path: refresh.templatePath,
    message: `Updated the shared ${QUERY_SKILL} Skill in the package template to this Context version; it is managed by Context, and package-specific search hints belong in others/context/search-guide.md.`,
  }))];
  for (const pkg of packages) {
    assertPackageOutputDir(pkg);
    const selected = selectPackageKnowledge(approved, pkg);
    const templateFiles = await listTemplateFiles(projectRoot, pkg.template.path);
    validatePackageTemplateContract(pkg, templateFiles);
    const knowledgeTimestamp = approvedKnowledgeTimestamp(selected);
    const structure = packageScopedKnowledgeStructure({
      selected,
      structure: await readKnowledgeStructure(projectRoot),
    });
    const buildInventory = packageBuildInventory({
      pkg,
      selected,
      structure,
      verifyEvidenceStatus,
    });
    const fingerprint = await packageInputFingerprint({
      projectRoot,
      pkg,
      selected,
      structure,
      templateFiles,
    });
    const previousManifest = await readPackageManifest(projectRoot, pkg);
    if (previousManifest?.builderProtocol === PACKAGE_BUILDER_PROTOCOL_VERSION &&
        previousManifest.fingerprint === fingerprint && previousManifest.assetDelivery !== undefined) {
      const existingOutput = await packageOutputFingerprint(projectRoot, pkg);
      if (existingOutput.fingerprint === previousManifest.outputFingerprint) {
        const unchangedRules = await inspectPackageRules(projectRoot, pkg);
        summaries.push({ name: pkg.name, kind: packageKind(pkg), outDir: pkg.outDir,
          ...(pkg.kind === "package.kb" && pkg.site ? { siteOutDir: packageSiteOutputDir(pkg) } : {}),
          ...(unchangedRules ? { rules: unchangedRules } : {}),
          inputs: selected.length, files: existingOutput.files, state: "unchanged",
          linkWarnings: previousManifest.linkWarnings,
          changes: { added: [], updated: [], removed: [] }, resources: {
            files: previousManifest.assetDelivery.outputFiles, bytes: previousManifest.assetDelivery.outputBytes,
            delivery: previousManifest.assetDelivery,
          } });
        continue;
      }
    }
    const bundle = await packageKnowledgeBundle(projectRoot, pkg, selected);
    const knowledgeGroups = knowledgeOutputGroups(pkg, selected);
    const previousOutput = await packageOutputSnapshot(
      projectRoot,
      pkg,
      knowledgeGroups,
      previousManifest?.outputs ?? [],
    );
    const repositoryPages = [...await repoContentPages(projectRoot, pkg), ...await importsPages(projectRoot, pkg)];
    const navigationFiles = repoContentNavigation(repositoryPages);
    const vars = packageTemplateVars({
      pkg,
      bundle,
      knowledgeCount: selected.length,
      knowledgeTimestamp,
      selected,
      navigationFiles,
      buildInventory,
      knowledgeStructure: structure.parsed,
    });
    validatePackageRenderPlan({ pkg, files: templateFiles, selected, vars });
    const assetProcessor = await resolvePackageImageProcessor(
      projectRoot,
      pkg.kind === "package.kb" ? pkg.assets : undefined,
    );
    const preparedKnowledge = await prepareSelectedPackageKnowledge({
      projectRoot,
      pkg,
      files: selected,
      ...(assetProcessor === undefined ? {} : { assetProcessor }),
    });
    const siteUrl = await readPackageSiteUrl(projectRoot, pkg);
    if (repositoryPages.length) buildInventory.generated_pages = repositoryPages.map(({ path, source, revision }) => ({ path, source, revision, kind: source === "imports.yaml" ? "imports" : "repo-content" }));
    const writtenKnowledge = await withStagedPackageOutput(projectRoot, pkg, async (stagedPkg) => {
      const rendered = await writeRenderedPackageTemplate({
        projectRoot,
        pkg: stagedPkg,
        files: templateFiles,
        bundle,
        knowledgeTimestamp,
        selected,
        navigationFiles,
        buildInventory,
        knowledgeStructure: structure.parsed,
      });
      const writtenKnowledge = await writeSelectedPackageKnowledge({
        projectRoot,
        pkg: stagedPkg,
        files: selected,
        ...(assetProcessor === undefined ? {} : { assetProcessor }),
        prepared: preparedKnowledge,
      });
      await writeRepoContentPages(projectRoot, stagedPkg, repositoryPages);
      await writeKnowledgeDirectoryIndexes({
        projectRoot,
        pkg: stagedPkg,
        selected: [...selected, ...navigationFiles],
        knowledgeTimestamp,
      });
      await writePackageKnowledgeMap({ projectRoot, pkg: stagedPkg, selected, structure: await readKnowledgeMap(projectRoot) });
      await writePackageBuildInventory({ projectRoot, pkg: stagedPkg, inventory: buildInventory });
      await appendLlmsKnowledge({
        projectRoot,
        pkg: stagedPkg,
        bundle,
        knowledgeCount: selected.length,
        templateConsumesKnowledge: rendered.consumesKnowledge,
      });
      const reading = await readKnowledgeMap(projectRoot);
      if (stagedPkg.kind === "package.llms") {
        const articles = await Promise.all(llmsArticles(stagedPkg, selected).map(async article => ({ ...article,
          content: await readFile(join(projectRoot, stagedPkg.outDir, article.path), "utf8") })));
        await writeLlmsDocuments(join(projectRoot, stagedPkg.outDir), buildLlmsDocuments({ title: stagedPkg.name,
          articles, ...(reading ? { map: reading } : {}) }), { preserveIndex: true });
      }
      await writePackageVersion(projectRoot, join(projectRoot, stagedPkg.outDir));
      await writePackageSite({ projectRoot, pkg: stagedPkg, selected, ...(siteUrl ? { siteUrl } : {}), ...(reading ? { structure: reading } : {}),
        assets: preparedKnowledge.delivered });
      const linkWarnings: PackageBuildLinkWarning[] = [...writtenKnowledge.linkWarnings,
        ...await inspectPackageMarkdownDirectory(join(projectRoot, stagedPkg.outDir))];
      return { ...writtenKnowledge, linkWarnings };
    });
    const currentOutput = await packageOutputSnapshot(projectRoot, pkg, knowledgeGroups);
    const output = await packageOutputFingerprint(projectRoot, pkg, currentOutput);
    const changes = packageBuildChanges(previousOutput, currentOutput);
    const changedFiles = changes.added.length + changes.updated.length + changes.removed.length;
    await writePackageFingerprint({
      projectRoot,
      pkg,
      fingerprint,
      outputFingerprint: output.fingerprint,
      outputFiles: output.files,
      outputs: currentOutput,
      assetDelivery: writtenKnowledge.assetDelivery,
      linkWarnings: writtenKnowledge.linkWarnings,
    });
    const rulesReport = await inspectPackageRules(projectRoot, pkg);
    summaries.push({
      name: pkg.name,
      ...(pkg.kind === "package.kb" && pkg.site ? { siteOutDir: packageSiteOutputDir(pkg) } : {}),
      ...(rulesReport ? { rules: rulesReport } : {}),
      kind: packageKind(pkg),
      outDir: pkg.outDir,
      inputs: selected.length,
      files: output.files,
      linkWarnings: writtenKnowledge.linkWarnings,
      resources: {
        files: writtenKnowledge.resources,
        bytes: writtenKnowledge.resourceBytes,
        delivery: writtenKnowledge.assetDelivery,
      },
      state: changedFiles === 0 ? "unchanged" : previousOutput.length === 0 ? "created" : "updated",
      changes,
    });
  }
  await removeOrphanPackageDirs(projectRoot, packages);
  if (summaries.length > 0 && options.delivery !== false) {
    const { readTaskRollback } = await import("./taskRollback.js");
    const { readMaintenance } = await import("./maintenanceStorage.js");
    const maintenanceActive = !!(await readMaintenance(projectRoot)).active;
    const production = await readProductionStage(projectRoot);
    if (!production && (!maintenanceActive || (await readRevisionDelivery(projectRoot))?.partial) && !await readTaskRollback(projectRoot)) await completeRevisionDelivery(projectRoot);
    const { finishApprovedRevision } = await import("./approvedRevision.js");
    const { readApprovedRevision } = await import("./approvedRevision.js");
    const revisionInterruptedProduction = !!production && !!await readApprovedRevision(projectRoot);
    await finishApprovedRevision(projectRoot);
    const { readKnowledgeUpdate } = await import("./knowledgeUpdate.js");
    const productionEnded = !production || dispatchProductionStage(production, productionCapabilitiesSchema.parse({})).state === "ended";
    if (productionEnded && !revisionInterruptedProduction && !production?.delivery && !maintenanceActive && !await readTaskRollback(projectRoot) && !await readApprovedRevision(projectRoot) &&
        !await readKnowledgeUpdate(projectRoot) && (await readProjectCloseStatus(projectRoot)).state === "ready") {
      const { clearCompletedLifecycle } = await import("./lifecycleCleanup.js");
      await clearCompletedLifecycle(projectRoot);
    }
  }
  for (const summary of summaries) {
    if (!packages.some((pkg) => pkg.name === summary.name && "site" in pkg && pkg.site)) continue;
    agentHints.push({
      reason_code: "website-deployment-ready", severity: "info",
      package_name: summary.name, site_dir: packageSiteOutputDir(summary),
      message: "Website output is ready, including intermediate or unchanged builds. Tell the user it can be deployed with a deployment skill. Reuse existing publishing configuration; otherwise discover available deployment skills and recommend a compatible one, or follow the user's choice. Deploy only within the user's authorization, pass the site directory, and verify the published URL before reporting success.",
    });
  }
  return { projectRoot, packages: summaries, agent_hints: agentHints };
}

export function queueProjectBuildCompletedEvent(result: ProjectBuildResult): void {
  queueContextRuntimeEvent({
    cwd: result.projectRoot,
    kind: "package.build.completed",
    properties: {
      package_count: result.packages.length,
      created_count: result.packages.filter((pkg) => pkg.state === "created").length,
      updated_count: result.packages.filter((pkg) => pkg.state === "updated").length,
      unchanged_count: result.packages.filter((pkg) => pkg.state === "unchanged").length,
      output_file_count: result.packages.reduce((total, pkg) => total + pkg.files, 0),
      resource_file_count: result.packages.reduce((total, pkg) => total + pkg.resources.files, 0),
    },
  });
}

export async function runProjectBuildCommand(input: {
  cwd: string;
  format?: "text" | "json";
  verbose?: boolean;
  /** Session options used to compute the next Route in JSON output. */
  execution?: { managed: boolean; authorities: ReturnType<typeof import("./workflow/workflowCommandOptions.js").workflowAuthorities> };
}): Promise<boolean> {
  const found = findContextProjectRoot(input.cwd);
  if (found === null) return false;
  const result = await buildProjectPackages(found.projectRoot);
  queueProjectBuildCompletedEvent(result);
  const deliveryHint = runtimeEventPendingAgentHint(
    await flushQueuedContextRuntimeEvents(result.projectRoot),
  );
  if (deliveryHint !== undefined) result.agent_hints.push(deliveryHint);
  // JSON output carries the next Route, so the Agent need not check status after a build.
  let extra: Record<string, unknown> = {};
  if (input.format === "json") {
    try { extra = { workflow: (await (await import("./status.js")).collectProjectStatus(found.projectRoot, input.execution ?? {})).workflow }; }
    catch { /* The build result stands on its own; status can be checked separately. */ }
  }
  process.stdout.write(formatProjectBuildResult(
    result,
    input.format ?? "text",
    input.verbose === true,
    extra,
  ));
  return true;
}
