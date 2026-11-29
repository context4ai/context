import { existsSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Command, CommanderError, Option } from "commander";
import { redactIndexerOutput, redactIndexerOutputText } from "@c4a/core";
import { registerContextWorkflowResourceCommands } from "./commands/resourceCommands.js";
import { registerProjectRunCommand } from "./commands/runProject.js";
import { continueAfterProjectReview } from "./project/workflow/workflowContinuation.js";
import { registerDebugCommands } from "./commands/debugCommands.js";
import { registerDocumentRevisionCommand } from "./commands/documentRevisionCommands.js";
import { registerVersionCommands } from "./commands/versionCommands.js";
import { registerTranslateCommands } from "./commands/translateCommands.js";
import { registerRuntimeEventLogCommands } from "./commands/runtimeEventLogs.js";
import { registerProjectActionCommands } from "./commands/actionCommands.js";
import { runDoctorCleanClaudePluginCache } from "./commands/cleanClaudePluginCache.js";
import { ContextError } from "./lib/errors.js";
import { bindWorkflowFailureDetail } from "./project/workflow/workflowExecutionContext.js";
import type { ContextWorkflowAuthority } from "./project/workflow/workflowTypes.js";
import { ErrorCategory } from "./lib/cliFeedback.js";
import { ExitCode } from "./types/exitCode.js";
import { readPackageVersion } from "./lib/packageVersion.js";
import {
  assertProjectWorkflowRevision,
} from "./project/statusCommand.js";
import { registerProjectSourceCommands } from "./project/sourceCommands.js";
import { registerProjectIndexerCommands } from "./project/indexerCommands.js";
import {
  runReviewApplyCommand,
  runReviewApproveAllCommand,
  runReviewDeprecateCommand,
  runReviewHtmlCommand,
  runReviewListCommand,
  runReviewMarkCommand,
} from "./project/review.js";
import { contextWorkflowAuthorities } from "./project/workflow/workflowFacts.js";
import {
  collectWorkflowAuthorityOption,
  workflowAuthorities,
} from "./project/workflow/workflowCommandOptions.js";
import { withDebugCliInvocation } from "./project/debugTrace.js";
import { withCommandReadCache } from "./project/commandReadCache.js";
import { applySourceModeOption } from "./project/remoteSourceAccess.js";
import { withContextRuntimeEventDelivery } from "./runtimeEvents.js";
import {
  registerProjectCloseAndBuildCommands,
  registerProjectEntryCommand,
  registerProjectInitCommand,
  registerProjectStatusCommand,
  registerProjectVerifyCommand,
} from "./registerProjectLifecycleCommands.js";
import { registerPluginCommands } from "./registerPluginCommands.js";
import { registerEvidenceCommands } from "./commands/evidenceCommands.js";
import { registerPackageCommands } from "./registerPackageCommands.js";

function inferErrorCategory(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("cannot be mounted") || lower.includes("mount matrix")) return ErrorCategory.MountMatrixViolation;
  if (lower.includes("is not registered")) return ErrorCategory.SourceNotFound;
  if (lower.includes("no .context") || lower.includes("not a context workspace")) return ErrorCategory.WorkspaceNotFound;
  if (lower.includes("lark-cli") || lower.includes("git rev-parse") || lower.includes("external")) return ErrorCategory.ExternalToolFailed;
  if (lower.includes("schema") || lower.includes("frontmatter") || lower.includes("invalid") || lower.includes("parse failed")) return ErrorCategory.SchemaInvalid;
  if (lower.includes("usage:") || lower.includes("requires") || lower.includes("must be") || lower.includes("not supported")) {
    return ErrorCategory.UserInputInvalid;
  }
  return ErrorCategory.Unknown;
}

function readQuickstartPath(): string {
  try {
    let dir = dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 8; i++) {
      const candidate = join(dir, "docs", "quickstart.md");
      if (existsSync(candidate)) return candidate;
      const pkg = join(dir, "package.json");
      if (existsSync(pkg)) return candidate;
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    /* fall through to relative fallback */
  }
  return join(dirname(fileURLToPath(import.meta.url)), "docs", "quickstart.md");
}

const GREEN = "\x1b[32m";
const RESET = "\x1b[0m";

function greenBox(lines: readonly string[]): string {
  const width = Math.max(...lines.map((line) => line.length));
  const border = `+${"-".repeat(width + 2)}+`;
  const body = lines.map((line) => `| ${line.padEnd(width)} |`);
  return `${GREEN}${[border, ...body, border].join("\n")}${RESET}`;
}

function headerHelpText(): string {
  return `${greenBox(["Local knowledge workspace CLI"])}\n\n`;
}

function quickstartHelpText(): string {
  return `\n${greenBox([
    "Quick start manual:",
    readQuickstartPath(),
    "Covers plugin installation, project initialization, and agent workflow handoff.",
  ])}\n`;
}

function assertKnownTopLevelCommand(argv: string[], program: Command): void {
  const commands = new Set(["help", ...program.commands.flatMap((command) => [command.name(), ...command.aliases()])]);
  for (const token of argv.slice(2)) {
    if (token === "-h" || token === "--help" || token === "-V" || token === "--version") return;
    if (token.startsWith("-")) return;
    if (!commands.has(token)) {
      throw new ContextError(ExitCode.UserError, `unknown command '${token}'`, {
        category: ErrorCategory.UserInputInvalid,
      });
    }
    return;
  }
}

/** Root workflow options of the running command, so a failure's follow-up
 * command keeps the same managed mode and authorities as a success would. */
let failureExecution: { managed: boolean; authorities: ContextWorkflowAuthority[] } | undefined;

export function handleCliFailure(
  err: unknown,
  options: {
    stderr?: Pick<NodeJS.WriteStream, "write">;
    exit?: (code: number) => never | void;
  } = {},
): number {
  const stderr = options.stderr ?? process.stderr;
  const exit = options.exit ?? ((code: number) => process.exit(code));

  // Failures land on stderr in the unified `✗ failed: <category>\n  detail`
  // shape so an LLM tail-reading stderr can route on the first line's
  // category token. ContextError carries a `category` in its detail object;
  // fall back to inferred/unknown for errors without structured detail.
  if (err instanceof ContextError) {
    const detail = failureExecution && err.detail ? bindWorkflowFailureDetail(err.detail, failureExecution) : err.detail ?? {};
    const category = typeof detail.category === "string" ? detail.category : inferErrorCategory(err.message);
    // Strip `category` from the rest so we don't print it twice.
    const rest = { ...detail };
    delete (rest as Record<string, unknown>).category;
    const filteredRest = redactIndexerOutput({ channel: "stderr", value: rest }).value;
    const safeMessage = redactIndexerOutputText({ channel: "exception-message", value: err.message });
    const restJson = Object.keys(filteredRest).length > 0 ? `\n  ${JSON.stringify(filteredRest, null, 2).split("\n").join("\n  ")}` : "";
    stderr.write(`✗ failed: ${category}\n  ${safeMessage}${restJson}\n`);
    exit(err.code);
    return err.code;
  }

  const message = err instanceof Error ? err.message : String(err);
  const safeMessage = redactIndexerOutputText({ channel: "exception-message", value: message });
  const machineCode = err !== null && typeof err === "object" && "code" in err && typeof err.code === "string"
    ? err.code
    : undefined;
  stderr.write(`✗ failed: ${inferErrorCategory(message)}\n  ${safeMessage}${machineCode === undefined ? "" : `\n  ${JSON.stringify({ code: machineCode })}`}\n`);
  exit(1);
  return 1;
}

export function createCliProgram(): Command {
  failureExecution = undefined;
  const program = new Command();
  program
    .name("context")
    .enablePositionalOptions()
    .version(readPackageVersion())
    .addOption(
      new Option("--workflow-revision <revision>")
        .hideHelp(),
    )
    .addOption(
      new Option("--workflow-authority <authority>")
        .hideHelp()
        .argParser(collectWorkflowAuthorityOption)
        .default([]),
    )
    .addOption(
      new Option("--workflow-managed")
        .hideHelp(),
    )
    .addOption(
      new Option("--workflow-resource-receipts <json-or-@file>")
        .hideHelp(),
    )
    .option("--source-mode <mode>", "read repository sources from local checkouts (default), Sourcegraph (remote), or Sourcegraph with checkout fallback (auto); overrides CONTEXT_SOURCE_MODE");
  program.hook("preAction", async (rootCommand, actionCommand) => {
    const options = rootCommand.opts() as Record<string, unknown>;
    applySourceModeOption((actionCommand.opts() as Record<string, unknown>).sourceMode ?? options.sourceMode);
    const rootAuthorities = workflowAuthorities(options.workflowAuthority);
    if (options.workflowManaged === true || rootAuthorities.length > 0) {
      failureExecution = { managed: options.workflowManaged === true, authorities: rootAuthorities };
    }
    if (typeof options.workflowRevision === "string") {
      const authorities = contextWorkflowAuthorities({
        managed: options.workflowManaged === true,
        authorities: workflowAuthorities(options.workflowAuthority),
      });
      await assertProjectWorkflowRevision({
        cwd: process.cwd(),
        expectedRevision: options.workflowRevision,
        managed: options.workflowManaged === true,
        authorities,
      });
      return;
    }
  });
  const baseHelpInformation = program.helpInformation.bind(program);
  program.helpInformation = () => `${headerHelpText()}${baseHelpInformation()}${quickstartHelpText()}`;

  registerProjectEntryCommand(program);
  registerProjectInitCommand(program);
  registerPluginCommands(program);
  registerEvidenceCommands(program);

  registerDebugCommands(program);
  registerDocumentRevisionCommand(program);

  registerContextWorkflowResourceCommands(program);
  registerProjectActionCommands(program);
  registerPackageCommands(program);

  registerProjectStatusCommand(program);

  registerProjectRunCommand(program, import.meta.url);

  const review = program
    .command("review")
    .description("Review draft project candidates and apply approval decisions");

  review
    .command("html [collection]")
    .description("Render a self-contained local review HTML page")
    .option("--all", "review all draft candidates across internal collections")
    .option("--out <file>", "output HTML path, defaults to .tmp/context-runtime/review/<collection>.html")
    .option("--open", "open the generated HTML with the system default browser")
    .option("--format <format>", "output format: text | json", "text")
    .action(async (collection: string | undefined, options: Record<string, unknown>) => {
      if (options.format !== "text" && options.format !== "json") {
        throw new ContextError(ExitCode.UserError, "--format must be text or json", {
          category: ErrorCategory.UserInputInvalid,
        });
      }
      await runReviewHtmlCommand({
        cwd: process.cwd(),
        ...(collection !== undefined ? { collection } : {}),
        ...(options.all === true ? { all: true } : {}),
        ...(typeof options.out === "string" ? { out: options.out } : {}),
        format: options.format === "json" ? "json" : "text",
        open: options.open === true,
      });
    });

  review
    .command("list [collection]")
    .description("List draft candidates for CLI review")
    .option("--all", "list draft candidates across internal collections")
    .option("--format <format>", "output format: text | json", "text")
    .action(async (collection: string | undefined, options: Record<string, unknown>) => {
      if (options.format !== "text" && options.format !== "json") {
        throw new ContextError(ExitCode.UserError, "--format must be text or json", {
          category: ErrorCategory.UserInputInvalid,
        });
      }
      await runReviewListCommand({
        cwd: process.cwd(),
        ...(collection !== undefined ? { collection } : {}),
        ...(options.all === true ? { all: true } : {}),
        format: options.format === "json" ? "json" : "text",
      });
    });

  review
    .command("original-revisions")
    .description("Propose, list or resolve revisions for pages kept as written (temporary, per review batch)")
    .option("--propose <file>", "add proposals from a YAML/JSON file or - (stdin); Context reads the original passage")
    .option("--resolve <id>", "remove a proposal whose decision was applied to the article, or all; repeatable", (value: string, previous: string[] = []) => [...previous, value])
    .option("--format <format>", "output format: text | json", "text")
    .action(async (options: Record<string, unknown>) => {
      if (options.format !== "text" && options.format !== "json") {
        throw new ContextError(ExitCode.UserError, "--format must be text or json", {
          category: ErrorCategory.UserInputInvalid,
        });
      }
      const { runOriginalRevisionsCommand } = await import("./project/originalRevisionsCommand.js");
      await runOriginalRevisionsCommand({
        cwd: process.cwd(),
        ...(typeof options.propose === "string" ? { propose: options.propose } : {}),
        resolve: Array.isArray(options.resolve) ? options.resolve as string[] : [],
        format: options.format === "json" ? "json" : "text",
      });
    });

  review
    .command("apply <payload-file>")
    .description("Apply scoped JSON/JSONL decisions and revision instructions")
    .option("--format <format>", "output format: text | json", "text")
    .action(async (payloadInput: string, options: Record<string, unknown>) => {
      if (options.format !== "text" && options.format !== "json") {
        throw new ContextError(ExitCode.UserError, "--format must be text or json", {
          category: ErrorCategory.UserInputInvalid,
        });
      }
      await runReviewApplyCommand({
        cwd: process.cwd(),
        payloadInput,
        format: options.format === "json" ? "json" : "text",
        afterApply: (projectRoot) => continueAfterProjectReview({ projectRoot, cliEntryPath: fileURLToPath(import.meta.url),
          managed: program.opts().workflowManaged === true,
          authorities: contextWorkflowAuthorities({ managed: program.opts().workflowManaged === true,
            authorities: workflowAuthorities(program.opts().workflowAuthority) }) }),
      });
    });

  review
    .command("approve-all [collection]")
    .description("Approve the complete current review scope under explicit managed authority or user confirmation")
    .option("--all", "approve all current draft candidates across internal collections")
    .option("--managed", "assert explicit current-conversation managed approval")
    .option("--force", "deprecated compatibility flag; use --confirmed for user approval")
    .option("--confirmed", "apply explicit user confirmation to the current report scope")
    .option("--verbose", "include candidate ids and materialized page paths in JSON output")
    .option("--format <format>", "output format: text | json", "text")
    .action(async (collection: string | undefined, options: Record<string, unknown>) => {
      if (options.format !== "text" && options.format !== "json") {
        throw new ContextError(ExitCode.UserError, "--format must be text or json", {
          category: ErrorCategory.UserInputInvalid,
        });
      }
      await runReviewApproveAllCommand({
        cwd: process.cwd(),
        ...(collection !== undefined ? { collection } : {}),
        ...(options.all === true ? { all: true } : {}),
        managed: options.managed === true,
        confirmed: options.confirmed === true,
        force: options.force === true,
        verbose: options.verbose === true,
        format: options.format === "json" ? "json" : "text",
        afterApply: (projectRoot) => continueAfterProjectReview({ projectRoot, cliEntryPath: fileURLToPath(import.meta.url),
          managed: options.managed === true || program.opts().workflowManaged === true,
          authorities: contextWorkflowAuthorities({ managed: options.managed === true || program.opts().workflowManaged === true,
            authorities: workflowAuthorities(program.opts().workflowAuthority) }) }),
      });
    });

  review
    .command("approve <candidate-id>")
    .description("Approve one draft candidate through the scoped quick gate")
    .option("--collection <collection>", "scope the quick approval to one internal collection")
    .option("--all", "scope the quick approval to all draft candidates")
    .option("--format <format>", "output format: text | json", "text")
    .action(async (id: string, options: Record<string, unknown>) => {
      if (options.format !== "text" && options.format !== "json") {
        throw new ContextError(ExitCode.UserError, "--format must be text or json", {
          category: ErrorCategory.UserInputInvalid,
        });
      }
      await runReviewMarkCommand({
        cwd: process.cwd(),
        id,
        status: "approved",
        afterApply: (projectRoot) => continueAfterProjectReview({ projectRoot, cliEntryPath: fileURLToPath(import.meta.url),
          managed: program.opts().workflowManaged === true,
          authorities: contextWorkflowAuthorities({ managed: program.opts().workflowManaged === true,
            authorities: workflowAuthorities(program.opts().workflowAuthority) }) }),
        ...(typeof options.collection === "string" ? { collection: options.collection } : {}),
        ...(options.all === true ? { all: true } : {}),
        format: options.format === "json" ? "json" : "text",
      });
    });

  review
    .command("reject <candidate-id>")
    .description("Reject one draft candidate through the scoped quick gate")
    .option("--collection <collection>", "scope the quick rejection to one internal collection")
    .option("--all", "scope the quick rejection to all draft candidates")
    .option("--format <format>", "output format: text | json", "text")
    .action(async (id: string, options: Record<string, unknown>) => {
      if (options.format !== "text" && options.format !== "json") {
        throw new ContextError(ExitCode.UserError, "--format must be text or json", {
          category: ErrorCategory.UserInputInvalid,
        });
      }
      await runReviewMarkCommand({
        cwd: process.cwd(),
        id,
        status: "rejected",
        afterApply: (projectRoot) => continueAfterProjectReview({ projectRoot, cliEntryPath: fileURLToPath(import.meta.url),
          managed: program.opts().workflowManaged === true,
          authorities: contextWorkflowAuthorities({ managed: program.opts().workflowManaged === true,
            authorities: workflowAuthorities(program.opts().workflowAuthority) }) }),
        ...(typeof options.collection === "string" ? { collection: options.collection } : {}),
        ...(options.all === true ? { all: true } : {}),
        format: options.format === "json" ? "json" : "text",
      });
    });


  review
    .command("deprecate <article-id>")
    .description("Mark an approved knowledge page as deprecated without deleting it")
    .option("--format <format>", "output format: text | json", "text")
    .action(async (viewRef: string, options: Record<string, unknown>) => {
      if (options.format !== "text" && options.format !== "json") {
        throw new ContextError(ExitCode.UserError, "--format must be text or json", {
          category: ErrorCategory.UserInputInvalid,
        });
      }
      await runReviewDeprecateCommand({
        cwd: process.cwd(),
        viewRef,
        format: options.format === "json" ? "json" : "text",
      });
    });


  registerProjectCloseAndBuildCommands(program);
  registerVersionCommands(program);
  registerTranslateCommands(program);
  registerRuntimeEventLogCommands(program);

  registerProjectSourceCommands(program);
  registerProjectIndexerCommands(program);
  registerProjectVerifyCommand(program);

  // Distribution to Cursor / Codex / other agents is delegated to the
  // community standard `npx skills add` (vercel-labs/skills, 45-agent
  // support). See README / acceptance-playbook §2b.

  program
    .command("clean-cache")
    .description("Clean orphaned Claude Code plugin caches")
    .option("--dry-run", "Report what would be deleted without removing anything")
    .action(async (options: Record<string, unknown>) => {
      await runDoctorCleanClaudePluginCache({ dryRun: options.dryRun === true });
    });

  return program;
}

export async function cli_main(argv: string[] = process.argv): Promise<void> {
  await withCommandReadCache(() => withDebugCliInvocation(argv, async () => {
    await withContextRuntimeEventDelivery(async () => {
      const program = createCliProgram();
      assertKnownTopLevelCommand(argv, program);
      const overrideExit = (command: Command): void => {
        command.exitOverride();
        command.commands.forEach(overrideExit);
      };
      overrideExit(program);
      try {
        await program.parseAsync(argv);
      } catch (error) {
        if (!(error instanceof CommanderError && error.exitCode === 0)) throw error;
      }
    });
  }));
}

export function isDirectCliInvocation(metaUrl: string, argv1: string | undefined): boolean {
  if (argv1 === undefined) return false;
  try {
    let resolved = argv1;
    try {
      resolved = realpathSync(argv1);
    } catch {
      // The argv path may not exist in unusual launchers. Still normalize
      // encoding so paths with spaces do not become silent no-ops.
    }
    return metaUrl === pathToFileURL(resolved).href;
  } catch {
    return false;
  }
}

const isDirectInvocation =
  typeof process !== "undefined" &&
  isDirectCliInvocation(import.meta.url, process.argv[1]);

if (isDirectInvocation) {
  // A reader that stops early (`context status | head`) must not crash the
  // command; it finishes its work and only the unread output is dropped.
  for (const stream of [process.stdout, process.stderr]) {
    stream.on("error", (error: NodeJS.ErrnoException) => { if (error.code !== "EPIPE") throw error; });
  }
  cli_main().catch((err: unknown) => {
    handleCliFailure(err);
  });
}
