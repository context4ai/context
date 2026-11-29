import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ContextError } from "../lib/errors.js";
import { ErrorCategory } from "../lib/cliFeedback.js";
import { ExitCode } from "../types/exitCode.js";
import { exchangeSourcegraphCode, SourcegraphRequestError, type SourcegraphSite } from "./sourcegraphClient.js";

const TOKEN_FILE = ".tmp/context-runtime/sourcegraph/token.json";
const LIMIT_FILE = ".tmp/context-runtime/sourcegraph/token-limit.json";
/** How long a reported temporary-token limit stops new authorization requests. */
const LIMIT_HOLD_MS = 30 * 60_000;

/** What the Agent does when the CLI has no usable token: one MCP call, then one command. */
export const SOURCEGRAPH_AUTHORIZATION_ACTION = {
  mcp_tool: "authorize_cli",
  arguments: { client: "context" },
  command: "context source sourcegraph-auth --code <code> --host <host> --format json",
  message: "Call the Sourcegraph MCP tool authorize_cli with client \"context\" once, then run this command with the returned code and host. "
    + "The CLI exchanges the code for a temporary read-only token and reuses it in this workspace; the token never appears in output. "
    + "If authorize_cli answers TEMPORARY_TOKEN_LIMIT, run context source sourcegraph-auth --refused TEMPORARY_TOKEN_LIMIT --format json instead of retrying.",
} as const;

export type SourcegraphSiteResolution =
  | { state: "ready"; site: SourcegraphSite; origin: "environment" | "authorization" }
  | { state: "authorization-required"; reason: string; next_action: typeof SOURCEGRAPH_AUTHORIZATION_ACTION }
  | { state: "token-limit"; reason: string };

interface SavedToken { host: string; token: string; expires_at?: string; max_expires_at?: string }

async function readJson(path: string): Promise<Record<string, unknown> | undefined> {
  try { return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>; } catch { return undefined; }
}

async function savedToken(projectRoot: string): Promise<SavedToken | undefined> {
  const value = await readJson(join(projectRoot, TOKEN_FILE));
  if (!value || typeof value.host !== "string" || typeof value.token !== "string") return undefined;
  // The idle expiry moves on every use, so only the hard limit retires a saved token locally.
  if (typeof value.max_expires_at === "string" && Date.parse(value.max_expires_at) <= Date.now()) {
    await forgetSourcegraphToken(projectRoot);
    return undefined;
  }
  return value as unknown as SavedToken;
}

/** The site and token for remote source reads. `SOURCEGRAPH_URL` and
 * `SOURCEGRAPH_API_TOKEN` win; a missing one comes from the token this workspace
 * received through MCP authorization. Other Sourcegraph CLI configuration is never read. */
export async function resolveSourcegraphSite(projectRoot: string): Promise<SourcegraphSiteResolution> {
  const url = process.env.SOURCEGRAPH_URL?.trim(), token = process.env.SOURCEGRAPH_API_TOKEN?.trim();
  if (url && token) return { state: "ready", site: { url, token }, origin: "environment" };
  const saved = await savedToken(projectRoot);
  // A saved token goes only to the site that issued it.
  if (saved && (token || !url || url.replace(/\/+$/u, "") === saved.host)) {
    return { state: "ready", site: { url: url ?? saved.host, token: token ?? saved.token }, origin: token ? "environment" : "authorization" };
  }
  const limit = await readJson(join(projectRoot, LIMIT_FILE));
  if (typeof limit?.recorded_at === "string" && Date.parse(limit.recorded_at) + LIMIT_HOLD_MS > Date.now()) {
    return { state: "token-limit", reason: "Sourcegraph refused a new temporary token: this account already has the maximum number of unexpired temporary tokens (TEMPORARY_TOKEN_LIMIT). "
      + "Wait until earlier temporary tokens expire (3 hours unused) or revoke them in the Sourcegraph user settings, then authorize again." };
  }
  return { state: "authorization-required", reason: "No Sourcegraph token is available for remote source reads.", next_action: SOURCEGRAPH_AUTHORIZATION_ACTION };
}

/** Called after a 401: the saved token expired unused or was revoked. */
export async function forgetSourcegraphToken(projectRoot: string): Promise<void> {
  await rm(join(projectRoot, TOKEN_FILE), { force: true });
}

async function writePrivate(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await rm(path, { force: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  await chmod(path, 0o600);
}

/** `context source sourcegraph-auth`: exchange a one-time code from MCP `authorize_cli`
 * and keep the temporary token for later commands in this workspace. */
export async function authorizeSourcegraph(projectRoot: string, input: { code?: string; host?: string; refused?: string },
  fetchImpl: typeof fetch = fetch) {
  const limitPath = join(projectRoot, LIMIT_FILE);
  if (input.refused !== undefined) {
    if (input.refused !== "TEMPORARY_TOKEN_LIMIT") throw new ContextError(ExitCode.UserError, "--refused accepts TEMPORARY_TOKEN_LIMIT only",
      { category: ErrorCategory.UserInputInvalid });
    await writePrivate(limitPath, { code: input.refused, recorded_at: new Date().toISOString() });
    return { outcome: "token-limit-recorded" as const, message: "Remote source reads are skipped (remote mode) or use local checkouts (auto mode) for the next 30 minutes; nothing is retried automatically." };
  }
  if (!input.code || !input.host) throw new ContextError(ExitCode.UserError, "Pass --code and --host from the MCP authorize_cli result",
    { category: ErrorCategory.UserInputInvalid, next_action: SOURCEGRAPH_AUTHORIZATION_ACTION });
  let host: URL;
  try { host = new URL(input.host); } catch { host = new URL("invalid:"); }
  if ((host.protocol !== "https:" && !(host.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(host.hostname)))
    || host.username || host.password || host.search || host.hash) {
    throw new ContextError(ExitCode.UserError, "--host must be the https API root returned by authorize_cli, without credentials, query or fragment",
      { category: ErrorCategory.UserInputInvalid });
  }
  const url = input.host.replace(/\/+$/u, "");
  let exchanged: Awaited<ReturnType<typeof exchangeSourcegraphCode>>;
  try { exchanged = await exchangeSourcegraphCode(url, input.code, fetchImpl); }
  catch (error) {
    if (!(error instanceof SourcegraphRequestError)) throw error;
    if (error.code === "TEMPORARY_TOKEN_LIMIT") {
      await writePrivate(limitPath, { code: error.code, recorded_at: new Date().toISOString() });
      throw new ContextError(ExitCode.ExternalToolError, "Sourcegraph refused a new temporary token (TEMPORARY_TOKEN_LIMIT). Do not retry: wait until earlier temporary tokens expire or revoke them in the Sourcegraph user settings. "
        + "Meanwhile remote mode skips repository sources and auto mode reads local checkouts.", { category: ErrorCategory.ExternalToolFailed, reason_code: "sourcegraph-token-limit" });
    }
    const invalid = error.code === "INVALID_CODE";
    throw new ContextError(ExitCode.ExternalToolError, invalid
      ? "The authorization code is unknown, already used or expired. Call authorize_cli again for a new code."
      : `${error.message}${error.retryAfter ? ` Retry after ${error.retryAfter} s.` : ""}`,
    { category: ErrorCategory.ExternalToolFailed, reason_code: invalid ? "sourcegraph-code-invalid" : "sourcegraph-exchange-failed",
      ...(invalid ? { next_action: SOURCEGRAPH_AUTHORIZATION_ACTION } : {}) });
  }
  await writePrivate(join(projectRoot, TOKEN_FILE), { host: url, ...exchanged });
  await rm(limitPath, { force: true });
  return { outcome: "authorized" as const, host: url, ...(exchanged.expires_at ? { expires_at: exchanged.expires_at } : {}),
    ...(exchanged.max_expires_at ? { max_expires_at: exchanged.max_expires_at } : {}),
    message: "Later commands in this workspace reuse this temporary read-only token until it expires or is revoked; authorize again only when a command asks for it." };
}
