# Changelog

All notable changes to Context are documented here.

## 0.7.113 - 2026-12-23

- A website page no longer fails to build because it links to a resource the package did not deliver; the page shows the same `Image omitted` notice the package uses (`File omitted` for a file that is not an image), in place of the image or the link to it. This covers `assets.delivery: "omit"` (the package itself still keeps and reports those links, as documented) and a stale translation that still names an image the original has since removed.
- A package page that links to an image over 1 MiB in a directory whose name contains a space now points to the optimized WebP that was delivered. Before, the page kept the original image path, which was not in the package, and the website build failed.

## 0.7.112 - 2026-12-22

- Translated website pages use the image the package delivered for the primary language: the WebP an oversized image was optimized to, its `git-raw` URL, or, for an image the optimizer left out, the same notice in place of the image or a link to it. Before, a translation kept the original image path, and a multilingual site whose page referenced an image over 1 MiB, or used `assets.delivery: "git-raw"`, failed to build.
- Website pages in every language rewrite only link destinations, so a clickable image (an image inside a page link) keeps both its image and its link. Before, such a page could be corrupted and fail the site build.
- A batch revision that adds new pages can be previewed and submitted in one pass: a new page's starting draft no longer carries a timestamp, so preparing it again gives the same input instead of `task-input-stale`. Review still sets the page's timestamp when it is applied.

## 0.7.111 - 2026-12-15

- `context translate submit` names what differs when a translation is rejected: a section-marker or link-target mismatch lists the missing and unexpected IDs or link targets (for example `Link targets must match the approved article (missing: next.md; unexpected: other.md).`), so no manual diff of the two files is needed. Validation stays all-or-nothing.
- `context task retire` no longer leaves a duplicate navigation entry: when the replacement already has its own page entry, the retired entry is removed instead of pointing to the replacement; it stays as a group without a target while it has children. The preview's `follow_up.navigation[].result` says which happens.
- `context verify` reports which fragment IDs differ in `approved-structure-section-mismatch` (only in the structure, only in the Markdown, repeated or empty) and points to `context revise` with full Markdown for adding or removing fragments.

## 0.7.110 - 2026-12-13

- The `context-inspect-search` Skill reads remote knowledge and code through any read-only knowledge-source MCP the host configures, not only one named `context-sourcegraph`. Its new reference `references/source-mcp.md` describes the shared operations, how to choose when several services are available (the host's preference; switch once only when a service is unreachable) and the Sourcegraph MCP parameters with examples; hosts can add supplements `source-mcp-*.md` in the same directory. Answers reuse ready https source URLs, otherwise pass the repository remote, commit, path and lines to the host's link resolver or cite them as text, never a link built from a resource identifier alone. `CONTEXT_QUERY_ACCESS_MODE` is unchanged.
- Production without cloning still needs the Sourcegraph MCP (with `authorize_cli`) or `SOURCEGRAPH_URL` and `SOURCEGRAPH_API_TOKEN`; the `context` Skill, the routine update, the knowledge-updates guide and the source-update procedure now say to keep `local` and report the need for remote access otherwise.
- Claude and Cursor command entries ship the references their Skill links to under `resources/<skill>/`, so `context-inspect-search` command links resolve in plugin and local installs.

## 0.7.109 - 2026-11-30

- The review report guidance (`open_next` and the knowledge-review procedure) allows a read-only local HTTP server for the report directory when the host can open only HTTP addresses; a host that can open files still opens the report file directly.
- When a task completes, its review reports are moved to `.tmp/context-runtime/review-archive/<completion time>/` instead of being deleted; the five newest archives are kept.
- Each `removed_citations` entry whose section still cites the same file of the same source (at other lines or with other text) is marked `same_file: true` with its `current_lines`; such entries normally need nothing. The mark appears in revision previews, submission receipts and the task completion summary.
- In `remote` mode, a repository skipped because it is not registered on Sourcegraph says how to read it after all: use `auto` mode, or register the repository on Sourcegraph. The skip itself is unchanged.
- While a refresh runs in batches (`more_batches: true`), a standalone revision between batches also leaves the workspace version to the last batch; `context status` reports `version_deferred` meanwhile. The last batch's update (without `more_batches`), `context version record` or `context task prepare` ends the deferral; without a batched refresh, revisions record their version as before.
- `context update --input` on a partial clone (a checkout with a promisor remote) downloads the cited files' contents at the processed commit, as `--pending` does since 0.7.95, so changed citations come with history evidence and suggested locations. This may use the network for partial clones; full clones are unchanged and never fetch.

## 0.7.108 - 2026-11-30

- A refresh of several registered sources in batches records the workspace version once. Add `more_batches: true` to the `context update --input` of every batch but the last: that batch is reviewed, closed and built as usual, but its Route does not ask for a version, so the next batch can start right after the build; the last batch records the one version and changelog entry. When earlier batches were committed and the workspace has no `v<version>` tag, the guidance has the last batch inspect and record the version against the commit before the first batch (`context version inspect --base <commit>`).
- `context source add repo` verifies the registered commit before writing it. In local mode the checkout must have it; a commit only its origin has is fetched once, and one neither has (for example a mistyped SHA) is refused. In `remote` and `auto` modes Sourcegraph must be able to read it, or a branch or tag of the remote must point at it (then it is registered with an `info` that `context update --pending` can prepare it); otherwise the registration is refused, including when Sourcegraph is unreachable or authorization is missing (the latter with the `source_authorization` step). `--allow-unverified-ref` registers such a commit with a warning, for example an older commit no branch or tag points at. In `auto` mode a commit the local checkout already has is also accepted.
- A repository that remote mode skips, whether in the update's scope or only cited by its pages, is reported in `skipped_sources` only: it no longer appears in `outside_scope` or `expand_scope`, so the update request is the same as with a readable checkout.
- In `remote` mode, `status`, `source add repo` and unreadable-commit messages no longer suggest restoring or cloning a local checkout.

## 0.7.107 - 2026-11-29

- Repository sources can be read from Sourcegraph instead of a local checkout. With `CONTEXT_SOURCE_MODE=remote` or `auto` (or `--source-mode` on `update`, `verify`, `status`, `revise` and the root command), `context update --input` and `--pending`, revisions, submission checks, `verify` and `status` read a registered repository's raw blobs at the registered commit, checked against their Git object ids, and compare commits with names-only diffs and directory lists. Citations, `changed_references`, reference evidence and `uncited_changes` (including `new_directory`) are the same as from a checkout; a deleted or retyped cited file gives the same `source-file-missing` or `source-file-type`, and every other remote failure is a read failure, never a citation change. Writing new pages, code parsing, `source restore` and `source ensure` still use checkouts.
- The default `local` mode behaves as before and sends no Sourcegraph request, even when `SOURCEGRAPH_URL` is set. In `remote` mode a repository Sourcegraph cannot serve (not registered, another code host, a subpath no registered path group fully contains, an unreadable registered commit, no token) is left out of the update with its reason in `skipped_sources`, and keeps its processed version; `auto` reads that repository from its checkout, except that without a token it asks for authorization like `remote`. `update` and `verify --format json` list how each repository was read in `source_access`; `status` marks remotely read sources with `access: remote` instead of checkout advice, without changing `ready`.
- `context source sourcegraph-auth --code <code> --host <host>` exchanges a one-time code from the Sourcegraph MCP tool `authorize_cli` for a temporary read-only token, kept in `.tmp/context-runtime/sourcegraph/token.json` (mode 600) and reused by later commands until Sourcegraph rejects it or it reaches its maximum lifetime; commands that need one return the `authorize_cli` step once, as the top-level `next_action` or `source_authorization`. `SOURCEGRAPH_URL` and `SOURCEGRAPH_API_TOKEN` take precedence. `--refused TEMPORARY_TOKEN_LIMIT` records that no more temporary tokens can be issued, so commands stop asking for 30 minutes.
- `context update --pending` asks Sourcegraph to prepare an unreadable registered commit's content and waits a bounded time; rate limits, full quotas and refusals are reported once, never retried. When only the processed commit is unreadable, history evidence and `uncited_changes` are reported as unavailable and the update still runs.
- Behavior changes with a remote mode: read-only commands (`status`, `verify`, revisions) contact Sourcegraph, and `verify` can report citation changes that a missing checkout previously left unchecked.
- The knowledge-updates guide, the `context` Skill and the routine update describe reading repositories through Sourcegraph and the authorization step.

## 0.7.106 - 2026-11-28

- Source updates read repository citations when the registered checkout lives outside the workspace, for example an existing checkout bound by `context source restore` through a symlinked `local` path. Every citation of such a repository was reported `unavailable` with `source-path-outside-scope`, including unchanged ones; unchanged citations are now current and changed ones come with their current text and history. Writing a new page from such a repository still reads checkout files and checks their captured digests; its registered location must be in the workspace (directly under the root is fine), its link may point to a checkout elsewhere, and reads stay inside that checkout. Repository reads still use Git objects of the registered commit and reject paths outside the repository; captured documents and notes must still stay inside the workspace.
- When a revision repeats an earlier citation's line numbers, `kept-reference-unresolved` now says which case applies: the text there changed (with the quote locator to submit when that text occurs once, resolves back to the same lines and is not a capture gap), the lines no longer exist, or the source cannot be read (with its reason). Source-update evidence suggests quote locators by the same rule.
- The batch preview of an approved revision (`action complete-current --preview` after `prepare-current`) checks citations of the processed sources the same way the submission does: a citation the updated source no longer confirms is reported as `processed-reference-stale` on every page instead of passing as a warning and failing only at submission.
- `context update --schema` prints the update input schema, which status, the pending-update response and the update's `expand_scope` already pointed to.
- When a revision cites a source that belongs to its source update but not to that page, the `source-outside-revision` error points to `task adjust` for the revision (and to `supporting_sources` in later source-update decisions) instead of asking to register a new source.
- Source-update guidance: document evidence is positional, so find the cited text in the current snapshot; changes that are only export formatting need no page revision; preview a source-update batch to find the citations to re-cite. The refresh section adds: register checkouts outside the workspace through a `.tmp/repo` alias, count run records as generated output, and report `file` sources whose local directory no longer exists.
- The knowledge-updates guide describes refreshing several registered sources: size them read-only with `git diff --name-status`, give a large repository or a monorepo its own batch, group the rest by requirement, and per batch check out, move `--ref`, recapture documents and run one `context update --input`. A source shared by several requirements moves in one batch and is listed once per requirement, since an update advances only the requirements it lists. The `context`, `context-plan` and routine-update guidance points there; "one new repository per stage" applies to new investigation only.
- A corrections-only request (in the task or the workspace `AGENTS.md`) leaves `new_topics` empty and carries the rule into each page's instruction; a revision under it adds nothing the instruction does not ask for. The guide also notes that `task adjust` with `refresh: true` keeps a source update's computed citation results; when they came from the local checkout, discard the update and start it again.

## 0.7.105 - 2026-11-27

- Lark capture retries a resource by itself after a timeout, a gateway error (502, 503, 504) or a dropped connection, up to three times with backoff, without stopping the other resources of the document. A waiting retry no longer holds a download slot, and a wave of failures halves concurrency once. Throttling (429, or Lark's `99991400`) still pauses and, once its budget is spent, stops the whole capture. Every lark-cli resource process now has a time limit (120 s; 300 s for files and video), and synced blocks share the same retries and limits.
- When required resources still fail, the retry returned by the Route keeps the images and files already saved for the same revision and identity, downloads only the missing ones and completes the snapshot. Whiteboards, Sheets, Base tables and synced blocks are read again. Saved resources take the byte budget before new downloads, and images skipped for budget stay skipped unless `maxBytesPerResource` or `maxTotalBytes` is raised; the capture report records the limits (`resource_budget`) only when an image was skipped for them.
- `captureLark` accepts `resources.files` and `resources.whiteboards` (`reference-only` or `bundle`; whiteboards also cover non-inline diagrams) to keep attachments or whiteboards as source references when a user asks not to download them. Snapshots written by earlier versions import unchanged, and default snapshots are written as before.
- Excluding a resource type by policy and capturing the same revision again saves the snapshot with placeholders and lists the change as degraded, instead of refusing it. Explicit `bundle` settings no longer disable reuse of an unchanged revision. The document capture procedure tells the Agent to run the Route's retry first, and to ask the user before excluding a resource type.

## 0.7.104 - 2026-11-26

- `kbPackage` accepts `rules` to decide what reaches Agent rule directories: `exclude` moves matching `standards`/`test` articles to `guides/` (reference tables and lookups), `alwaysApply` writes `alwaysApply: true` into the frontmatter of rules that must load in every session, and `limits` (`fileKb`, default 16; `totalKb`, default 64) sets the size check. `context package build` reports a `rules` warning with the oversized files and an instruction for `src/index.ts` when a rule file or the rules directory exceeds a limit; the build output is unchanged. When the workspace SDK is older than the CLI and would ignore `rules`, the report carries `version_alignment` and asks to upgrade the SDK first. Packages without `rules` keep their build fingerprint, so upgrading the CLI does not rebuild them.
- The production guide reserves `standards` and `test` for short binding rules and sends reference material to product or architecture collections. The `context` Skill tells the Agent to propose `rules` settings from the warning, apply them only after the user agrees, and rebuild.

## 0.7.103 - 2026-11-25

- A production stage waits only for its own documents. Other registered documents still waiting for capture are listed as `deferredCaptureSources` in `context status` and no longer block planning, writing, Review or delivery. Before a stage exists, the capture Gate also returns the exact `context action prepare-current --revision … --source …` command for requirements whose documents are all captured, so that request can start while the other documents wait for read permission.
- `context status`, `context version inspect` and `context version record` report a workspace SDK pinned below the running CLI (same major version) as `version_alignment`, with the upgrade instruction. The version alignment guide now requires committing `package.json` with the lock file, and a routine update without knowledge changes may deliver the SDK upgrade on its own.
- The website build checks internal links and anchors on custom pages and fails, listing them, when one has no target. The page customization guide documents the heading ID rule and states that custom pages are for presentation; knowledge from another team is registered as a versioned `file` source.
- The `context` Skill routes "bring in another team's package or wiki and follow it" to a versioned `file` source, with keeping the pages as written or rewriting them as the user's choice. Guides that mention the knowledge map point to `context task adjust`, and verification claims state the check and its result. The generated `AGENTS.md` notes that its SDK docs follow the workspace SDK.

## 0.7.102 - 2026-11-24

- `context source add repo --local <new path>` replaces the committed `sources/repo/<batch>/<module>` link when it still points at a checkout that no longer exists. It previously failed with `EEXIST`, and `source ensure` and `update --pending` then reported the source as inaccessible.
- Submitting a source update decision without `stage: source-update` now says which stage is expected, as an approved revision already did.
- The production stage guide says what to do with `previous_drafts` after a plan amendment replaces a task: copy each draft into the new task's directory and revise it.

## 0.7.101 - 2026-11-24

- `context-plan` now standardizes research for existing knowledge collections: a stakeholder intake, identifying each collection's kind and real upstream, a sampled quality audit against code, scored approaches with feasibility and risk, navigation impact and package design, and a conclusions-first research report built with the bundled zero-dependency `templates/research-report/build.mjs`. The PLAN template records purpose, constraints, decisions, existing collections and the target structure.
- A `file` source can follow versioned external content: `context source add file <name> --local sources/<kind>/<name>@<version> --origin-kind <kind> --origin-id <id> --origin-version <version>` records an origin, adds `sources/<kind>/` to `.gitignore` and stores the version in the snapshot. Context never installs it; registration returns an install hint (built in for `git`), a missing install is a deferred acquisition gap whose next step installs the registered version, and symbolic links are rejected. Site provenance links to the origin version.
- `--layout tree` keeps a file source's folders and the images and small data files its documents link to. `--document-ext` captures JSON, YAML or other text files as citable documents. `--freeze` keeps a source's snapshot and stops capturing it, for example after its original is archived.
- A knowledge map entry can be `hidden: true`: it and its descendants stay out of website navigation and the "All articles" fallback while their articles count as placed and remain in package navigation and LLMS, so content can be delivered in a package with only an entry article on the main site.
- Requirements can set `preserve_original: true` to keep target pages as written: articles keep each page's title, sections, order and wording, and contradictions with the code are proposed with `context review original-revisions --propose` (Context reads the original passage). Proposals are temporary per review batch: the review report shows them above their articles, `context status` reminds about them, and `--resolve` removes them once the decision is applied to the article and recorded in the changelog.
- File capture no longer stops on a missing, out-of-source, conflicting or oversized (over 5 MB) linked asset: the link stays as written and is reported in `asset_gaps`.
- A source update lists an unreadable source outside its scope once, with its citation count, instead of once per citation, and lists only the missing Lark resources of its own sources (`context status` still lists all). Updating one repository in a workspace with many unrestored checkouts produced a Route over 1 MB.
- `context task adjust` with `knowledge_map` now reports the map's own input errors, such as a root entry without `parent: null`. It previously reported the unrelated source-adjustment fields.

## 0.7.100 - 2026-11-16

- Before production requirements exist (`src/indexers.yaml` missing), the Route's resource commands such as `context resource materialize context.source-boundary` now carry a valid workflow revision. Previously they carried `requirements-configuration` and always failed with "workflow revision is invalid".

## 0.7.104 - 2026-11-26

- The routine update example now starts the scheduled task content with a plain line naming the Context Skill instead of a slash command. Some schedulers expand a leading slash command into the Skill text and drop the rest, so the run never saw its paragraph and `ROUTINE_POLICY` and stopped to ask what to do.

## 0.7.99 - 2026-11-13

- `context task rollback` no longer gets stuck with an unfinished production stage: `context close` and the build accept the active rollback, and the rollback cleanup removes the stage. Previously close stopped with `production-not-complete` and the cleanup could not run.
- The rollback preview shows what happens to the current production stage (`production.effect`): `discard-whole-task` deletes the stage, its unfinished tasks and its working directory at cleanup; `keep` means only a page revision that interrupted production is rolled back, and production resumes unchanged. Previously abandoning such a revision also deleted production.
- While a rollback is active, the build no longer checks a partial-delivery selection that the rollback removed ("No reviewed articles can be delivered"); the rollback cleanup settles it.
- Rollback cleanup removes production before the rollback record, so a cleanup that fails can be retried.
- A production stage prepared after a rollback was applied (for example with a `prepare-current` command obtained earlier) is no longer deleted when that rollback finishes; the rollback now records that it found no stage, and only the stage it disclosed can be discarded.
- Rolling back a page revision with a requested partial delivery no longer stops `context close` with "Partial revision delivery is no longer active": the rollback cancels that delivery selection and lists its pages in the preview (`discarded_revision_delivery`). A selection left behind by a rollback applied with an older version is ignored by `context close`, and the rollback cleanup removes it.

## 0.7.98 - 2026-11-11

- With `CONTEXT_LARK_IDENTITY=bot`, a document the bot cannot open (Lark code 3380004) is now read again as the user, as the bot mode intends; previously this real error did not trigger the fallback.
- A Lark capture records which identity read the document, why the bot could not read it, and access changes made during the capture in its capture report. `context status` keeps showing a fallback ("the bot could not read this document … it was read as the user", with the risk and what to do) after the capture finished; reports written before this version remain valid.
- An unchanged Lark revision is captured again in full when it is read by a different identity than before or when access changed during the capture, instead of reusing the earlier snapshot.
- When a document cannot be acquired, the warning keeps its next step and the Lark error (credentials hidden) instead of only the cause; a document the capturing identity cannot open (code 3380004) asks to have it shared instead of suggesting to sign in again.

## 0.7.97 - 2026-11-10

- Production-stage article submissions report every citation problem of the article at once, one entry per fragment. A citation that repeats an earlier citation's lines keeps that evidence: it stays when the text is unchanged, follows the text when it moved to one unique place, and is reported with its state (changed, ambiguous or unreadable) and, when available, where the text now is; the current text at the old lines is never signed in its place.
- `context action complete-current --preview` also checks production-stage article files: every problem of every task in one run, without saving anything. Plans and report decisions have no preview.
- A citation of a source file the source does not own lists the files it does own. A citation of a source outside the task names the requirement in `src/indexers.yaml` to extend and every task (this one and those depending on it) that the plan amendment must replace.
- A captured document's capture gap (`> Resource unavailable: ...`) cannot be cited, in revisions and in production; citations of the captured text around it are accepted, including a table row whose other cells were captured.
- A synced block whose source document the capturing identity cannot open (Lark code 3380004) is a permission gap like an unreadable whiteboard: the document is saved and the gap listed. Permission gaps say how to close them: request the app scope at https://open.larkoffice.com/app, or ask the document's owner to share it.
- Refreshing an unchanged Lark revision no longer refuses to save when a resource captured before is now a permission gap, a missing source or an image preview; the snapshot is saved and the result lists each downgrade. Other resource failures still keep the old snapshot, and an unreadable body never replaces it.
- Production planning checks whether a repository checkout matches its registered commit with a time limit that grows with the number of files, without taking Git's index lock, and retries once; a check that cannot finish is reported as unchecked instead of making the source unavailable.
- Long Git fetches and clones (source recovery, content download, commit fetch) continue while Git's progress shows more objects or more received bytes (warnings and repeated lines do not count), stop after about five minutes without progress, and stop and report after 30 minutes; previously they stopped after a fixed two minutes. Failure reasons name the source and hide credentials.
- When a production stage has unavailable sources, `context action prepare-current` checks them again instead of reusing the failed result, and the refresh error's next command keeps the `--input` file. `prepare-current` output returns the next Route, keeping the command's `--managed` mode.
- `context version record` refuses while drafts still await review, unless the workflow itself reached version recording (partial delivery).
- After delivery, a knowledge-map-only change (`context task adjust` with `knowledge_map`) routes to recording a patch version and building, instead of asking to resume production, also when the change or its version was committed first or a note beside the workspace (such as a TODO file) changed with it. The knowledge updates guide describes how to merge unpublished intermediate versions into one entry.
- `context source remove` no longer counts the sources and capture phases that the project builds from the source registry as references to the source; declarations written in the project's own files, in any module, still block removal.
- Output piped to a reader that stops early (`context status | head`) no longer crashes the CLI with `EPIPE`.

## 0.7.96 - 2026-11-09

- `context plugin install --local` for Claude and Cursor also installs the `resources/` folders that the installed commands link to (for example the routine update and version alignment references); previously those links were broken in local installs. Global installs were not affected. Like skills, an existing folder is replaced only if an earlier local install wrote it unchanged.
- Local installs keep each command's bundled front matter, as global installs do; the local `context` command is no longer marked `disable-model-invocation`. The entry description says Context may start when the user asks in the conversation to produce, update, revise, publish or recover Context knowledge, and not for ordinary planning, design or coding.
- Revision submissions and batch previews report every citation problem of a page at once instead of one per attempt, including citations whose source cannot be read. A line range beyond the end of the cited file is reported with the paragraph, the citation and the file's line count.
- A paragraph whose text and citations are both unchanged keeps its citations when the checkout of a source it cites is missing, so a revision of other paragraphs is no longer blocked. A paragraph whose text changed is still checked; when its source cannot be checked, the error names the source.
- A revision that processes a source version (for example the pages of a source update) can no longer keep a citation of that source that the processed version no longer confirms, including in paragraphs it does not rewrite. Preview and submission list each such citation with its paragraph and lines and, when the earlier text is available locally, where it now maps. Stale citations of other sources are kept and returned as `reference_warnings`, also in the compact completion summary. Citations that only moved are still relocated automatically, and sources that cannot be checked on this machine block only paragraphs whose text changed.
- The "source checkout is not accessible" error names the source.
- `context verify` reports an unreadable source once, with the number of citations and pages it leaves unchecked, instead of one warning per citation. Contents not downloaded and registered commits not yet fetched on this machine are reported the same way, not as changed citations. A page's changed-citation warning lists every failing citation with its source, file and lines, not only the first fragment that failed.
- `context task maintain`, `context task advance-maintenance` and `context build --format json` return the next Route in `workflow`, as `context version record` does, so no separate status check is needed. The Route keeps the session's managed mode and explicit authorities, also when `context run` executes the build.
- `context version inspect` offers `reusable_version` only for a version that is not yet on the remote default branch (as last fetched); a merged version is reported as `merged_to`. When the remote branch cannot be read, the earlier rule applies, and tagged versions are never reused. Its `input_example` suggests the version to record: the reusable one, otherwise the next patch.
- `context source recovery-plan` says that `mode: clone` makes a shallow, partial clone that checks out only the required directories.
- Skills: run Route commands with the workspace's own CLI when it pins one; after each piece of Agent work continue with `context run --until blocked-or-complete`; do not copy a `translation` record into translated front matter, because the CLI writes it.

## 0.7.95 - 2026-11-08

- The entry Skill enters the existing workspace named by the host or the user before running the entry, cloning it when the current directory does not have it. Requests about existing knowledge (routine updates, revisions, source updates, recovery, progress checks) never create a new workspace; a missing configured workspace is reported instead. Routine update triggers start with a short paragraph naming the knowledge base and the goal of the run.
- Routine updates state the effective review, publish and time-budget settings and where they came from before any other step, and repeat them in each report; later turns keep them even when the original trigger is no longer visible. The trigger's review settings take precedence over the host's review settings, and an explicit plain-language statement that the whole run is managed and reviewed by the agent delegates both reviews.
- `context update --pending` downloads the contents of cited files that a partial clone (`--filter=blob:none`) does not have yet, in one request per source, for the new commit and for the processed commit where its text is needed. Only that command uses the network, once before reading, and the checkout and its files are not changed. An explicit `context update --input` now reads only what the checkouts already have and says so when a commit or contents are missing; previously it also fetched a missing registered commit. When the new commit's contents cannot be downloaded, the update stops and reports the source, the number of files and the reason, and the agent chooses how to make them available. Elsewhere, a cited file whose contents are not downloaded is reported as `source-content-missing`, separately from a path that does not exist at the commit (`source-file-missing`), without network access.
- The source-update request lists `uncited_changes`: per repository, the changed files that no approved page cites, grouped by directory with added, modified and deleted counts and marked new directories; lock files and unambiguous generated output (such as `node_modules/`, `dist/` or `*.min.js`) are left out. It reads Git trees only. When the processed and new commits cannot be compared, the entry says the changes are unknown.
- Routine updates also assess uncited changes: lasting knowledge goes into an existing page's instruction or `new_topics`, at most five new pages per run (the rest into the PLAN), placed under the existing top-level categories with the run's delegated review. "No knowledge changes" now means neither cited nor uncited changes hold lasting knowledge. The routine reference also says where a Lark document's captured revision is recorded, that a `reopen-cleared-task` Route is not unfinished work, and that every source cited by the candidate pages must be restored before writing.
- Source-update evidence for a repository citation includes `suggested`: the lines the source diff maps the old citation to, with their text and a ready locator; when those lines are ones an earlier citation used, the locator is a unique quote (or no suggestion is given), since repeating those line numbers keeps the earlier evidence.
- Revision previews, receipts, batch outcomes and the compact completion summary list `removed_citations`: earlier citations a section no longer carries. A citation is kept when the section still cites the same source and file with the same content, so a line move in the same file is not listed, but the same text from another file or source is.
- `context source recovery-plan` includes a fill-in `input_example` for `context source restore`.
- A registered commit that the checkout does not have yet is reported as "not in the local checkout yet" instead of a missing source folder. When `context update --pending` cannot fetch it, the message asks to check that the commit SHA exists.

## 0.7.94 - 2026-11-08

- Routine updates revise affected articles as the current state of the knowledge, without patch notes or change remarks in the article text.
- After `context source add repo --ref <commit>`, `context update --pending` fetches a registered commit that the source checkout does not have yet; `status` and `verify` stay local and report it as missing. When it cannot be fetched, `context update --pending` stops with instructions to check out that commit, instead of reporting every citation as a missing file.
- The HTML review report starts in the workspace language (`context.language`); a language chosen in the report is still remembered.
- Each applied Review batch, managed or confirmed by the user, keeps its own copy of the report under `.tmp/review-reports/`, which delivery cleanup does not remove, and `report_path` points to it; the scope report (`all.html`) is still rewritten by the next batch.
- `context version inspect` in a workspace kept in a subdirectory of a larger Git repository compares only that directory, and `--base` works there; the repository's own tags are not taken as workspace versions.
- Links to another page's section use its section ID, which every language keeps; heading anchors differ per language. The site translation guide and the translation step say so, and the guide now separates `removed` translations (deleted) from other `orphans` (kept).

## 0.7.93 - 2026-11-08

- Changes requested while a revision batch is unapproved join that batch, including the pages of a source update: `context task maintain` and `context revise` add the page to the current Review instead of queueing behind delivery or failing as busy. A page already drafted in the batch restarts from its latest draft. Approval closes the batch; later requests queue for the next one. Translation and version recording wait until no maintenance is queued.
- `context task retire` inside an unapproved batch schedules the retirement with that batch. Its preview lists pages whose links need updating (they join the batch), navigation entries that will point to the replacement, and translations that become orphaned. The Review report shows the planned result, and the final Review apply computes it on the final drafts in the same write. When only translations of removed pages remain, `translate prepare` deletes them itself; new orphans are no longer hidden by an earlier translation receipt.
- After approval and before delivery finishes, `context task record-fix` records a mechanical correction made without another Review, with its reason.
- `complete-current --preview` checks every page of a prepared revision batch with the submission rules without saving workflow state, Candidates or source-region caches. A resubmitted earlier citation with the same lines keeps its earlier evidence (moved if needed); quote and heading locators select the current text.
- A fragment may cite up to five distinct source files (previously three); the eight-region limit is unchanged. Earlier CLI versions reject such fragments.
- The Review report lists every navigation change, including entries for pages outside the batch, and the command output includes the same list. Source-update evidence moves out of the Route into a file. Translation tasks diff against the source text that was last translated, even when it was never committed.
- Clearer next steps: rejected batch submissions offer correcting an out-of-scope citation or adjusting scope; fully accepted batches are no longer labelled paused; `task adjust` completes in one call when newly added material is already local; `review html --open` without a graphical session returns the path to open instead of calling `xdg-open`; YAML errors from unquoted `: ` suggest quoting.
- Routine updates: a scheduled "routine update" request follows one documented procedure (resume earlier work, check sources for changes before fetching, one batch at a time within a time budget, merge per batch, publish once), configured by the host's `ROUTINE_POLICY`; the trigger only narrows the scope. Routine runs keep the top-level navigation and report proposed changes instead of waiting. When the host allows upgrading to a minimum version, a missing CLI is installed once instead of stopping.
- Version alignment: the entry Skill states the Context version it ships with. When entering production, the Agent compares it with the CLI and the workspace SDK and upgrades all three to the latest release of the current major version; moving to a new major version is presented to the user with the latest release of both majors and a recommendation. The SDK upgrade is committed with the next delivery.

## 0.7.92 - 2026-11-07

- Reduce repeated workspace, snapshot and source reads during status and source updates. Repository evidence uses fixed-commit Git object reads; read failures remain distinguishable from missing files. Verification continues with source recovery warnings, while an unreadable source selected for update still blocks that update. Status no longer reports passing evidence when verification did not complete.
- Prepare and submit ordered batches of approved-article revisions through the existing task-file transport. Each article retains its own validation and write boundary; interruptions report which tasks were saved and leave the remaining suffix resumable. Managed submissions retain their managed recovery route.
- Classify unchanged and moved citations by their signed line digest without requiring a local history cache. Source updates can show verified historical excerpts and explicit Lark formatting-only proposals without rewriting unaffected prose. Ambiguous or changed evidence remains an Agent decision.
- Make identical version-record replays a no-op and allow metadata-only corrections to the latest untagged record. Ignore Agent plan files in formal content snapshots and preserve content detection across supported digest migrations.
- Keep complete Lark snapshots when a same-revision acquisition fails or downgrades previously materialized resources to previews or references. Retry incomplete captures, preserve generic projections, repair damaged manifests and support verified snapshot restoration from Git history.
- Generate an HTML report before applying review decisions, including managed review, after recovering interrupted transactions. Report-generation failures stop the apply. Add explicit orphan-lock recovery and improve maintenance queue ordering, pending-update diagnostics and concise status output.

## 0.7.91 - 2026-11-02

- The HTML review report has labelled previous and next buttons (“Previous −” and “Next +”, 上一页 − and 下一页 + in Chinese) at the top right, left of “Copy revision notes”, and the same `-` and `+` keys. They step through the articles under review in navigation order. From the home page, `+` opens the first article and `−` is disabled; `−` on the first article returns home, and `+` is disabled on the last article. The keys are ignored while typing revision notes or when combined with Ctrl, Cmd or Alt, so browser zoom keeps working.

## 0.7.90 - 2026-10-28

- A `context update --pending` decision can now revise existing pages whose citations did not change. The update lists them in `scope_pages`; they need no decision, but when an addition or a shared change affects one, include it with an `instruction`. Previously only pages with changed citations could be submitted, so such a page was rejected as not a candidate.

## 0.7.88 - 2026-10-28

- `context update --pending` processes registered repositories whose commit moved past the version approved knowledge was processed at, such as after `context source add repo --ref <sha>`. Only pages whose cited text changed become update candidates, listed with their sections in `changed_references`; the update still asks for one scope decision covering additions and shared dependencies, and the new commit settles, with moved citations updating their locations, only after that decision. The workspace Route runs it before the idle task gate, `source add repo` returns a `next` hint for it, and `verify` warnings point to it when a cited repository moved.
- Reading earlier settled commits works in shallow and partial checkouts: each commit is checked once and fetched once when missing, concurrent references share one reader and read one file at a time per checkout, and a commit the remote no longer has fails every read at once instead of retrying per file.

## 0.7.87 - 2026-10-26

- Each website article now ends with its sources as a map. The article's sections sit in the middle and the documents they cite sit around them in flat blobs, grouped by where each document comes from: a repository directory, Lark documents or notes. Sections are purple; repository files are green, Skills magenta, Lark documents blue and notes orange. Hovering a section or document highlights what it is linked to and shows the cited line ranges; clicking a document opens the cited lines and clicking a section scrolls to it. A List view shows the same documents by group, and narrow screens show only the list. Other articles citing the same documents are linked below. The map is computed during `context build` from the recorded references, registered sources and committed snapshots, so it needs no agent step. Set `site.sourceMap: false` to keep the plain source list.
- The `context` entry Skill includes a source checklist template a team can fill in before a knowledge base is built, and explains how to register sources from a filled checklist; the planning Skill asks once whether a checklist exists before inventorying sources.

## 0.7.86 - 2026-10-26

- Website emphasis now follows the CJK-friendly amendment to CommonMark through `markdown-it-cjk-friendly`, replacing 0.7.85's built-in rule. Any East Asian wide or full-width character beside a `*` run, including full-width punctuation, counts like whitespace when deciding whether the run opens or closes emphasis; `_` and runs with no CJK character beside them keep the CommonMark result. Clean content renders as in 0.7.85.
- `context build` keeps the shared `context-knowledge-query` Skill current. When a kb template's copy differs from the shipped Skill in the same language, the build replaces it and reports a `package-query-skill-refreshed` agent hint, so a package no longer declares one Context version while carrying an older version's Skill. Package-specific search hints stay in `others/context/search-guide.md`; a package that needs its own query Skill adds it under a different name.
- Lark capture merges adjacent runs of the same inline style and keeps whitespace outside emphasis markers, so `<b>A</b><b> </b><b>B</b>` becomes `**A B**` instead of `**A**** ****B**`. Paragraphs inside table cells and list items stay on separate lines (`<br>` in tables) instead of running together. Existing snapshots change only when they are captured again.

## 0.7.85 - 2026-10-25

- Website bold and italic text now closes after CJK punctuation. CommonMark only ends `**…**` after punctuation such as `？`, `）` or `、` when whitespace or more punctuation follows, so Chinese like `**用 MCP 还是知识包？**不在…` showed the asterisks literally. The site renderer now treats a Chinese, Japanese or Korean letter on the outer side of the markers like whitespace. Delimiters with no CJK letter beside them render exactly as before, and sites built with an earlier CLI re-render on the next build.
- The `context-knowledge-query` Skill now answers along an evidence chain: it navigates package pages, widens to linked pages and candidates, traces each claim's recorded sources, investigates code at the recorded commit along imports and calls, and stops once the remaining gaps cannot change the answer. It also covers duplicate definitions, versions, document evidence, conditional answers and reporting knowledge updates.

## 0.7.84 - 2026-10-24

- The default package query Skill is now `context-knowledge-query`, replacing `knowledge-query`. It is identical in every Context package and declares `metadata.shared` and its Context version, so a package manager can install one copy that searches every Context package available to a project. Its search script lists the packages it found (`--list`), ranks across them or within one (`--package`), and also reads directories named in `CONTEXT_KNOWLEDGE_PACKAGES`. When a page's text does not settle a question, the Skill follows the page's repository sources at their recorded commit through authorized host tools.
- Package-specific search hints move to a new `others/context/search-guide.md` template file, so tuning one package no longer changes the shared Skill.
- `context build` replaces a workspace template's `knowledge-query` Skill with `context-knowledge-query`, adds the search guide when it is missing, and reports the replacement as an agent hint.

## 0.7.83 - 2026-10-23

- Upgrading the CLI now re-renders an existing website on the next build, even when its knowledge and settings are unchanged. Page and navigation rendering live in the CLI, so the site renderer version now includes the CLI version; previously only theme changes invalidated a built site, and an upgrade such as 0.7.82's sidebar order did not appear until the site output was deleted. Fresh clones were not affected.

## 0.7.82 - 2026-10-23

- Website sidebars and section pages follow the knowledge map order at every level. Articles and directories can now be interleaved, for example an overview article before a guides directory; directories are no longer moved ahead of sibling articles. Sites whose map already lists directories first look the same.

## 0.7.81 - 2026-10-22

- Repo sources accept an optional repository-relative `subpath`, both as a `source add batch` repo field and as `source add repo --subpath`. A module directory inside a monorepo can now be registered from `remote` and `ref` alone, or from a checkout root. A `local` path inside the checkout still sets the scope itself, and a conflicting `subpath` is rejected rather than silently overriding it.
- Unsupported batch fields now list the fields that item type accepts. The source-capture procedure describes the registration fields directly instead of asking the Agent to look up the command schema.

## 0.7.80 - 2026-10-21

- Reuse Markdown link parsing within a command and its in-process workflow steps. Pure parsing results have a separate bounded cache, leaving file freshness and workflow authority checks unchanged. Returned links remain isolated from caller edits; no background service or cross-process cache is introduced.

## 0.7.73 - 2026-10-19

- Plugin host discovery now preserves the inherited PATH, matching the environment used to launch commands, and safely quotes executable names.
- Permission-sensitive production submission tests use a native temporary filesystem so shared development mounts do not change their assertions.

## 0.7.72 - 2026-10-15

- Settling a source update or a revision queue no longer leaves `knowledge/structure.yaml` stale. When citations were relocated or repository content references advanced, the structure kept its previous input hash, so `verify` reported "Structure is stale; run Close" until Close ran again. The hash is now recomputed with the rewritten references; a structure that was already stale stays stale for Close.
- Settlement can relocate citations on a machine without the local source region cache, such as a fresh clone. For repository sources it reads the cited region from the previously settled commit and uses it only when it still matches the recorded digest; otherwise the citation is kept and reported as before.
- A source update whose scopes name `processed_version` no longer leaves the workspace write lock behind when the repository checkout differs from its pinned ref. The error is returned and the lock is released.
- Kept pages whose `repo-content:` citations changed or cannot be confirmed are now listed in the source update's `reference_warnings`. Settlement still re-signs these citations to the current repository text, so the receipt is the only place they are reported.
- The package output guide no longer says the website theme follows the operating system; websites open in light mode until the reader switches.

## 0.7.71 - 2026-10-14

- `translate prepare` uses the stale translation itself as the draft and, when Git history holds the approved version it was translated from, writes a `source_diff` from that version. Without history, `source_diff` is `null`. Translations no longer store `source_parts`; existing ones are read as before. Drafts are never overwritten and are removed after a successful submission. A kept draft (`draft: kept`) has no `source_diff` and must be aligned with the whole current article, because the source may have changed again since it was written. The draft generation records, `rebase-required`, `*.unrecorded.md`, `*.previous.md` and the per-article `source_digest` submission field are removed.
- Replacing a task in a plan amendment no longer copies its draft. The old draft directory is listed in `previous_drafts`, also when the same amendment is replayed, and in the new task's `task.md` on every preparation.
- Planning no longer adds a revised article's cited sources to its task. Omitted citations are still inherited when submitting; list a source in the plan to re-confirm it.
- Submission receipts no longer echo `resolved_references`.
- Installation instructions list Bun alongside Node.js 20: knowledge workspaces install their dependencies with `bun install`.
- A fragment may cite regions from at most three distinct source files, with several regions per file and up to eight regions in total; previously it was limited to three regions. Existing knowledge stays valid, but structures with more than three regions in a fragment cannot be read by earlier CLIs.
- Rejected revision references are reported as user input (`user-input-invalid`) with the fragment and input path: an unmatched locator, an oversized fragment, or a source outside the revision, which now lists the allowed sources. Source-update decisions that omit a candidate page or name a page that is not one are reported the same way and list those pages.
- A `heading` locator may include its ATX marker (`## Install`); the marker also selects the heading level.
- `translate prepare` reseeds a leftover draft whose body is still the unedited seed, such as one left by an earlier CLI, and gives it a `source_diff` instead of reporting it as `kept`.
- Reader pages also expose each fragment ID as an anchor, so links such as `page.md#upgrade` resolve, unless a heading on that page already owns the slug.
- When a source update settles, citations of kept pages whose text only moved in the updated source are relocated, so `verify` no longer reports them. Repository content keeps its own settlement. Kept pages whose cited text changed or cannot be confirmed are listed in the completion result's `reference_warnings`; the citations keep their previous locations, and the pages can be corrected with `context revise` after the update queue finishes.
- A revision citing a source outside its scope explains how to add new independent evidence: register the source, associate it with the requirement in `src/indexers.yaml`, then run `context task adjust`.
- A source added with `context task adjust` during a multi-page revision stays citable by the remaining queued pages. Repeating the adjustment for an unchanged source no longer discards pages already prepared in the batch.
- The translation guide explains that `source_diff` is `null` when approve-and-translate rounds ran without a commit in between.
- The README documents installing the `c4a` plugin in Claude Code or Codex by adding this repository as a plugin marketplace; the CLI is still installed from npm.

## 0.7.70 - 2026-10-14

- Revising an existing article no longer fails because its old citations are outside the new task's sources. A fragment that omits `references` keeps its validated citations; listing references re-confirms them against the task's authorized sources. Only candidate or approved citations are trusted, never a failed draft's.
- Revision tasks come with an `edits.yaml` skeleton that lists the existing fragment IDs. A complete draft written before the skeleton appeared is still submitted as a whole article.
- Plan amendments accept an article path in `after`, resolve it to the current task, and reject replaced or excluded tasks with a list of candidates. When a replacement keeps the same editing base, its draft is carried to the new task. Sources already authorized and cited by the revised article are added to its task. A plan without `stage` is rejected with an example.
- A citation can be located by `heading` (Markdown files) or by an exact `quote` instead of line numbers. The CLI resolves it to lines and echoes the result in `resolved_references`; stored locators are still line ranges.
- `translate prepare` is incremental: it reports changed sections, titles and surrounding text; writes drafts that keep unchanged translations; and writes a submission file. A draft edited against an older source must be reconciled and confirmed with `source_digest`. A draft without a generation record is set aside as `*.unrecorded.md`. Existing translations gain `source_parts` baselines once, without changing reader text.
- Website translations may translate prose in `text`, `txt`, and `plaintext` code blocks while preserving commands, paths, placeholders, block counts, and language markers. Other code blocks remain unchanged; Mermaid labels can still be translated.
- On multilingual websites, in-page and cross-page anchors keep the reader's language and scroll to the matching heading, including repeated clicks and back/forward navigation.

## 0.7.67 - 2026-10-14

- Knowledge websites open in light mode regardless of the system color scheme. The reader's light/dark and language choices are remembered per origin by default, so sites on one origin share them.
- `context build` no longer compares cited source regions or adds a "Source regions need review" notice to pages, so publishing builds no longer need the registered source checkouts. `context verify` still reports changed, moved or missing regions; run it before publishing.

## 0.7.66 - 2026-10-13

- Knowledge websites no longer collapse custom slots, such as a homepage banner, for readers who open them in dark mode. Slots remounted for these readers now finish loading before they replace the prerendered markup, so the old and new content swap in the same frame.

## 0.7.65 - 2026-10-13

- Inline code in knowledge website articles that names a cited repository file, one of its directories, or the unique name of such a directory (for example a Skill name) links to that path at the recorded revision, shown with a link icon and a dotted underline. Bare file names, uncited or ambiguous names stay plain text, as do headings and existing links.
- Writing guidance asks authors to name cited repository files, directories and Skills in inline code instead of hand-writing repository links or adding source-link columns.

## 0.7.64 - 2026-10-13

- The knowledge website homepage no longer highlights the first section in the top bar; a `site.nav` link to the current page, such as a documentation home link, is highlighted instead.
- Changelog cards show the title on one line, truncated, while collapsed, and wrap the full title when expanded; long titles no longer widen the page.

## 0.7.63 - 2026-10-13

- Section landing pages of a knowledge website show each first-level group as a card, two per row and one on narrow screens, instead of one long list.
- A `site.nav` link with `position: "start"` appears before the knowledge sections, for example a documentation home link.
- More menu targets and other pages outside every section no longer show the first section's sidebar or highlight it in the top bar; the More menu is highlighted instead.

## 0.7.62 - 2026-10-13

- Approved articles targeted by `site.more` no longer need a knowledge map entry: package builds, knowledge map adjustments and structure approval accept them, and review reports no longer list them as unplaced.
- The README, contributing, support and development guides now link to the documentation site at context4ai.org and describe the Context ecosystem.

## 0.7.61 - 2026-10-12

- Apply a reader's saved light or dark choice from the first paint of a knowledge website; pages no longer flash the system scheme before loading.
- Reader languages inherit unset homepage title, slogan, description and actions from the site's own homepage settings.
- Knowledge websites show a centred, localized 404 page with a link back home, instead of the default page offset by the sidebar.
- Planning guidance compares cited repository files by object ID before reading content and batches partial-clone object fetches, avoiding long stalls during version updates.
- Diagrams render in a single frame in offline Review as well as on websites; edge labels use a smaller font, sit centred on the edge they annotate and fully cover it, subgraph titles keep clear of the subgraph border, and site paragraph styles no longer push node text below centre.

## 0.7.60 - 2026-10-08

- Publish knowledge websites in several languages with `site.locales`; translations live under `translations/<tag>/`, track the approved content they were written from, and show a notice when stale or missing.
- Add `context translate status|prepare|submit|skip` with structural validation of sections, code blocks and links, and a workspace Route step before the version is recorded.
- Add `site.nav`, `site.more` and `site.socialLinks`; More menu items may target approved articles kept outside the knowledge map, and origin paths link to sibling applications on the same domain.
- Include translations in package freshness and add the `translation` changelog trigger.

## 0.7.50 - 2026-10-03

- Register same-repository documentation and authored Skills without copying their bodies into knowledge; maintain safe relative symlink entrances.
- Preserve historical repository paths and commits in evidence, detect relocated document regions and changes across entire Skill directories.
- Add optional repository entrance pages, original-source links, localized navigation and offline build fallbacks.
- Support repository-content references in the bundled evidence plugin and local or remote query workflows, including incomplete symlink-index coverage.
- Keep invalid-registration maintenance advisory, provide actionable repair guidance and reject invalid build inputs without replacing prior outputs.

## 0.7.43 - 2026-10-01

- Upgrade repository evidence enrichment to ABI 2, attaching compact references to individual read items without replacing original content.
- Preserve batch item identity for repeated paths and ranges; report evidence diagnostics without treating registered references as verified source reads.
- Adapt remote query guidance to bounded default reads, file-only search and per-file match limits while preserving local retrieval paths.
- Validate the bundled plugin ABI and retain known official artifact digests for safe workspace upgrades.

## 0.7.42 - 2026-09-30

- Read approved knowledge and recorded code evidence remotely without requiring a checkout; preserve local and offline retrieval paths.
- Bundle a read-only repository Wasm plugin that attaches section evidence and commit-specific source URLs to knowledge reads.
- Add `context evidence install` and workspace initialization support with explicit nested-repository scope selection and protection for custom plugins.
- Reuse ready evidence links without repeated source-registry lookup or link formatting, while retaining source verification and partial-result boundaries.

## 0.7.40 - 2026-09-29

- Use optional read-only remote code evidence at recorded repository baselines before retrieving unavailable local sources.
- Preserve repository identity, fixed commits, returned line ranges, partial batch results and permission boundaries during evidence retrieval.
- Retain local/offline query paths and existing knowledge retrieval and production source workflows.

## 0.7.36 - 2026-09-22

- Clarify source inventory counts and failure reasons without treating retained workspace evidence as a new task's missing material.
- Preserve current workflow resource receipts when resuming tasks and refresh Routes after CLI upgrades.
- Recommend thirty documents per planning stage with a fifty-document maximum; retain one newly researched repository per stage.
- Require scope confirmation for broad discovery and human intervention above five hundred documents, including delegated planning.

## 0.7.35 - 2026-09-22

- Add the community `context-plan` Skill for project research, broad source updates, staged production handoffs and Git-backed plan recovery and completion.
- Support task-scoped plan and article review delegation while retaining default human review, trusted authorization boundaries and stage continuation policies.
- Add workspace-free, fixed-identity Lark snapshot fetching and validated local snapshot import, retaining capture provenance and embedded resources without fetching them again.
- Stage Lark source registrations with shared validation and bounded atomic commits; preserve partial-success receipts and avoid unchanged registry writes.
- Add optional registration checkpoints, status queries, replay, bounded progress output, and scoped cancellation.
- Add resumable Wiki directory discovery with fixed identity, page receipts, object deduplication, and bounded throttling recovery, without creating production tasks.
- Recognize current revision drafts when binding navigation before content approval.
- Share candidate validation between navigation and Review; rejected drafts cannot authorize new bindings.
- Return unplaced article diagnostics and navigation recovery guidance with review reports.
- Capture independent embedded resources concurrently with bounded throttling retries and a shared cooldown.
- Recognize nested application-scope failures without changing resource identity; preserve usable whiteboard previews when raw export is denied.
- Inline complete small workflow Routes while retaining file-based fallback and existing authorization and read-receipt checks.
- Keep capture-only requests out of article production, reuse URL registration and capture receipts, and retain string diagnostics in compact output.
- Keep source baseline details in provenance and citations rather than reader-facing article prose.

## 0.7.34 - 2026-09-22

- Restrict Bot-to-User fallback to whole-document reads, restarting pagination
  and keeping the selected identity fixed for every embedded resource.
- Use the official same-identity image preview after download permission denial,
  label previews explicitly, and retain unavailable-resource references without
  requesting another identity's credentials.
- Recognize structured HTTP permission failures and preserve partial capture
  diagnostics through source manifests and workflow warnings.
- Reuse query and delivery instructions, verify symbolic version boundaries,
  and resolve citations against the actual inspected source revision.

## 0.7.30 - 2026-09-21

- Add explicit User/Bot identity selection for Lark reads, retaining User as
  the default and allowing bounded authorization fallback from Bot to User.
- Let capture instructions limit task-wide document image collection with
  ON/OFF/count policies, defaulting to ten documents and Agent self-checks.
- Search approved knowledge before preparing original sources, reuse query
  checks and batch evidence reads and citations. Compare versions only when
  the question or evidence warrants it, retaining source and freshness limits.

## 0.7.29 - 2026-09-21

- Explain decisive mechanisms and scoped evidence in complex query answers,
  with semantic sections where helpful and concise answers for simple questions.
- Assess code evidence needs after document investigation and before article
  planning, with an explicit assessment for plans exceeding 30 article tasks.
  Keep the assessment advisory and independent document work unblocked.
- Reuse authorized repository recovery choices and continue from returned
  preparation handles without restarting accepted work.
- Diagnose missing repository directories and broken module links separately
  from Git startup failures, with actionable recovery commands.

## 0.7.26 - 2026-09-21

- Expose `context-inspect-search` to configured host routing while keeping its
  user-facing command explicit, so knowledge Bots can invoke it without
  searching installed plugin files.

## 0.7.25 - 2026-09-21

- Distribute package inventory and website mapping metadata under
  `others/context/` while retaining the existing package-root copies.
- Let installed knowledge-query Skills locate fully installed packages through
  the distributed inventory and resolve website maps from either supported
  metadata location.

## 0.7.23 - 2026-09-20

- Add stable Agent policy switches for production entry, source access, Review,
  package choices, Git delivery, publication and recovery. Preserve Route
  authority while allowing Bot overrides above managed and ordinary defaults.
- Reduce repeated confirmation for bounded work-start reports, previously
  approved deletion or restoration scopes and explicit Review recovery, while
  keeping top-level navigation and large-image decisions visible.
- Keep Lark capture on the available CLI by default and support an isolated
  fallback executable through `CONTEXT_LARK_CLI_BIN`, without replacing the
  host's global `lark-cli`.
- Clarify generated workspace version and delivery guidance so version recording
  does not imply a commit or publication, and already published content still
  requires a version increment.
- Require an explicit agent for local plugin installation. Host targets use
  repository subdirectories; `all` installs every host, `auto-detect` detects
  repository host directories with a standalone fallback, and `standalone`
  writes directly to the supplied directory. Global installation is unchanged.

## 0.7.20 - 2026-09-18

- Query installed or host-provided knowledge packages without requiring a local
  workspace or CLI; prepare relevant sources concurrently with reading.
- Retrieve recorded source revisions in reusable isolated sparse checkouts,
  without entering production recovery or changing registered source state.
- Consolidate inspection guidance and require concise, source-backed answers.
- Support repository-local skill installation with host detection, explicit
  host targets and conflict protection, without changing global configuration.
- Include the document capture, revision recovery and Review fixes documented
  in 0.7.18 and 0.7.19 in this community release.

## 0.7.19 - 2026-09-17

- Explain missing requirement/source associations when adding independent evidence to an active revision, with safe recovery instructions and unchanged authorization checks.
- Render removed Review content with red text and the Remove badge, without the colored section background or left border.

## 0.7.18 - 2026-09-17

- Accept equivalent Lark resource count maps regardless of JSON key order; preserve validation of incorrect counts and resource records.
- Scope approved-page revision capture gates to the revision evidence; preserve global source inventory and normal production capture gates.
- Explain missing revision stages and discourage task cleanup or source deletion as error recovery.
- Document acquisition failures now retain valid registered snapshots or report deferred evidence gaps without blocking unrelated delivery; repository restoration and validation remain strict.
- Include the updated context-inspect-search workflow for isolated source recovery, recorded-revision comparison, and bounded read-only investigation.

## 0.7.17 - 2026-09-17

- Share reader typography between websites and Review, fix navigation style leakage,
  and use theme-aware green additions, amber changes and red removals in both modes.
- Apply review status colors to code and diagrams; keep modification badges aligned
  with content and show removed navigation and previous content explicitly.

- Keep version checkpoints current when the first website build creates the
  default theme; retain detection of custom theme edits and keep freshness reads side-effect free.

- Allow accepted draft articles to be placed in the knowledge map before Review,
  while preserving candidate integrity and navigation validation.
- Explain partial delivery in production Routes and work-start guidance so
  unrelated source recovery tasks do not block completed article review.

## 0.7.16 - 2026-09-17

- Share configurable light/dark color tokens across websites, Review and diagrams;
  scaffold an optional workspace theme file and fall back when it is absent.

- Expand diagram authoring guidance with eleven complete bilingual scenario
  recipes, source-preserving Mermaid examples and semantic repair guidance.
- Share themed Mermaid rendering between websites and offline Review reports,
  with fit, zoom, full screen, source fallback and default ELK flowchart layout.
- Keep diagram source in Markdown and include browser assets only in reports
  that contain diagrams.

## 0.7.12

- Allow partial delivery to enter Review before checking the approved link graph;
  keep link validation mandatory before close and build.
- Preserve unfinished production while an independent article revision is
  reviewed, built, retried or completed without changes.
- Refuse lifecycle cleanup while production still has unfinished work, even
  when a separate revision has completed its own Review.
- Preserve Mermaid diagrams' natural maximum width and use compact navigation
  through tablet widths to prevent horizontal page overflow.

## 0.7.9 - 2026-09-11

- Unify website navigation and LLMS ordering around the editable knowledge map,
  retain newly approved pages, and publish websites beside knowledge packages.
- Add workspace SemVer and source-attributed changelog cards, recording versions
  before final builds and returning the next workflow Route directly.
- Fix LLMS browser UTF-8 detection, duplicate landing links and deployment-base
  paths; preserve consistent layout for LLM Docs and Changelog.
- Support bounded parallel knowledge production with isolated worker outputs,
  coordinator-owned writes and recovery back to serial execution.
- Reduce intake and Provider-selection overhead with batch title metadata and
  validated compact selections; improve task recovery and parser preparation.

## Earlier unreleased work

- Replaced the parallel Indexer authoring and review paths with one current-action
  workflow covering Provider setup, Partition, Author, Composer, Layout, final
  Review, close, recovery, and targeted revision.
- Connected runtime parsers, captured Markdown, and accepted extension fragments
  through one authorized workset projection while keeping remote tool enrichment
  optional and local-first.
- Removed the legacy material-answer, metric-audit, hard-rule, document-optimization,
  prose compile, read-window, duplicate Review, and Indexer-specific close surfaces.
- Upgraded the bundled community Code and Markdown Indexers with semantic partitioning,
  reader-focused templates, compact metadata, visible page titles, and deterministic
  package projection.
- Added deterministic local dogfood summaries derived from approved knowledge,
  close, verify, build freshness, and runtime cleanup without retaining Review or
  evidence audit ledgers.
- Added and integrated the TypeScript, JavaScript, Go, Rush, MDX, Thrift, Proto,
  OpenAPI, GraphQL, CSS, SCSS, SQL, JSON, YAML, and TOML parser capability chain.

## 0.7.1 - 2026-08-31

- Migrated workflow resources to the independent Agent Graph file, Graph
  Action, and Host Action protocols and pinned Agent Graph 0.3.0.
- Replaced the unused contract-overlay signature, trust-bundle, and project
  authorization path with one digest-bound static validation receipt.
- Preserved Provider integrity, monotonic overlay conformance, stale-result
  rejection, question-authority validation, and atomic registry application.

## 0.6.19 - 2026-08-26

- Made code-index quality checks precede every candidate review path, so human
  review only starts after the mechanical coverage and density gates pass.
- Measured reader-facing code-index content without Context control comments,
  and kept review guidance consistent with the enforced quality dimensions.
- Added one conversational workflow-mode choice when a request does not choose
  ordinary review or fully managed operation, without adding repeated Gates.
- Included the HTML reports actually used for human review in the final summary
  while excluding managed and force-approval reports.

## 0.6.19-preview.2 - 2026-08-26

- Made Lark capture prefer user credentials while safely falling back to the
  bot identity only when the user credential path is unavailable, and kept the
  selected identity consistent across document and embedded-resource reads.
- Added closed handling for zero-exit `ok=false` Lark responses and an explicit
  `lark-cli update` recovery when structured XML fetch support is unavailable.
- Treated a repository containing only `.git` as an empty initialization target.
- Added an independent code and Markdown/MDX inventory baseline so custom
  extractors cannot report a hand-picked evidence subset as complete coverage.
- Required independently discovered page entries, route registrations, service
  operations, and relationship-specific evidence in code-index audits.
- Rejected template headings in Section bodies and preserved multi-source
  evidence through approved code-index Markdown.
- Blocked likely credential literals before Lark evidence snapshots are written.
- Prevented managed document optimization from keeping actionable signals due
  to time, workload, batch size, or an unanswered input request.

## 0.6.19-preview.1 - 2026-08-25

- Reduced the disposable code-index audit state by persisting only its decision
  receipt, scope identity, retry metrics, and conditional reviewed-page hashes;
  the complete mechanical report is recomputed from current knowledge.

## 0.6.19-preview - 2026-08-25

- Renamed the reader-facing code collection to `codeindex` and added an
  idempotent, conflict-safe migration for legacy `codegraph` workspaces.
- Added per-module source inventory and independent mechanical quality
  dimensions for file/LOC analysis, document reading, stable entries, public
  exports, profile-selected boundaries, facts, explanation, page size,
  implementation body, evidence scope, and template residue.
- Made aggregate custom extraction Section-only, so empty template sections
  and copied instructions cannot become knowledge pages.
- Added a shared managed and ordinary audit loop with concrete repair actions,
  a three-attempt problem ledger, and one aggregated human-guidance Gate when
  the same modules still fail absolute bounds.
- Expanded source-backed document revisions from local formatting repairs to
  Section-scoped `keep`, `repair`, `reshape`, and mechanically justified
  `omit` decisions.
- Added deterministic editorial signals for unfinished drafts, placeholders,
  difficult tables, unstable references, sensitive-value candidates, and
  other reader-facing quality problems.
- Preserved destinations, code, numbers, identifiers, source boundaries, and
  approved baselines while keeping revision audit state out of package output.

## 0.6.18 - 2026-08-24

- Added a mandatory Agent semantic audit for completed code-index extraction,
  including thin-content, evidence-scope, source-coverage, section-depth, and
  relationship signals with managed revision loops.
- Added an ordinary Review escape path: after a report-access failure, the
  user's exact current-conversation phrase `强制批准` can authorize one
  revision-bound, whole-scope approval without a copied decision Payload.
- Kept the full code-index audit report in the workspace while excluding it
  from knowledge-package output and upload.
- Made concurrent Context writers wait for the active owner and reuse its
  completion result instead of causing avoidable lock-retry loops.

## 0.6.17 - 2026-08-24

- Enabled conservative document optimization by default for newly initialized
  workspaces while preserving the current setting of existing workspaces.
- Added `--no-optimize-docs` to the single Agent entry and direct initializer,
  and documented how users can enable or disable revisions later.

## 0.6.16 - 2026-08-24

- Added optional source-faithful document optimization that stores only changed
  pages as adjacent `__revision.md` files and rebuilds unchanged content
  deterministically from approved knowledge.
- Added a conversational `context revise` entry backed by an Agent Graph Route,
  with unique target resolution, conservative Markdown validation, stale-source
  protection, and automatic return to package build after a valid correction.
- Added bundled image delivery with deterministic per-file and package budgets,
  plus path classification that keeps revision files out of ordinary knowledge
  discovery and published package paths.

## 0.6.15 - 2026-08-23

- Added explicit per-module code index plans that classify module type, stable
  entries, public protocols, output ownership, exclusions, and source lifecycle
  before extraction starts.
- Added business-neutral module archetype and facet procedures so Agents classify
  all modules first, read only the matching templates, and produce one deduplicated
  index plan before the measured extraction preview.
- Added one cached batch preview for all pending code extraction phases, with
  per-index-unit page estimates and hard stops above 300 pages in both ordinary
  and fully managed workflows.
- Added streaming custom extractor previews and generic inspection adapters so
  unsupported protocols can request supplementary material without coupling the
  community packages to a specific framework or business domain.
- Added mandatory structural probe coverage for custom adapters when a known
  TypeScript, React Router, Go, Rush, or protocol capability matches the source;
  aggregate pages remain valid only when their evidence covers those facts.
- Distinguished project-authored source-backed relationships from parser-owned
  AST relationships in extraction receipts and approved graph projections.

## 0.6.13 - 2026-08-23

- Clarified debug startup so a new workspace receives `--debug` through
  `context entry`/`context init`, while existing workspaces continue to use
  `context debug enable`.
- Created the recommended `.tmp/agent-payloads/` scratch directory during
  initialization and documented how to recreate it after scratch cleanup.

## 0.6.12 - 2026-08-22

- Added Agent guidance for publishing a completed Context build directly from
  its output directory, while preserving human review by default and using
  automatic merge only when the user explicitly requests direct publication.

## 0.6.11 - 2026-08-21

- Deferred code `source_ref` reverse lookup until every declared extraction phase is indexed, so a cold runtime continues the remaining phases instead of reporting provisional stale evidence.

## 0.6.10 - 2026-08-21

- Made repository recovery identity transport-independent by matching the full namespace/repository path while preserving pinned-commit and subpath validation.
- Added Gate-owned managed fast paths that preserve ordinary inspection and resolution capabilities while skipping redundant HTML review surfaces and dialogue resources under current-conversation authority.
- Added ordinary-mode guidance after workspace creation and source capture that explains the review/fully-managed trade-off before later approval rounds.

## 0.6.9 - 2026-08-21

- Consolidated initialization, workspace relocation, and ongoing workflow handling behind one `/c4a:context` agent entry backed by the read-only `context entry` resolver.
- Renamed the Agent Graph workflow entry from `continue` to `context` while keeping the Provider route as the sole lifecycle authority.
- Renamed the community plugin identity from `context@c4a` to `c4a@c4a` and removed the retired public init and continue command surfaces.

## 0.6.6 - 2026-08-19

- Added an optional, package-configured command sink for successful workspace activation, initialization, knowledge close, and package build runtime events; community packages remain disabled by default.
- Preserved optional runtime event sink metadata in linked and release-prepared CLI manifests.

## 0.6.5 - 2026-08-18

- Made Git-derived asset URLs part of package freshness so a changed commit or remote cannot leave a previously built package incorrectly ready.
- Made mixed-manifest repository extraction plugin-owned, allowing TypeScript and Go extractors to receive their declared manifest without a global language guess.
- Kept project-defined extraction code behind the managed subprocess boundary while retaining in-process execution for built-in deterministic phases.
- Clarified the Git requirements for commit-templated raw asset URLs in SDK and workflow reference documentation.

## 0.6.4 - 2026-08-18

- Added optional Go and Rush structural extractors, including a portable WASM Go parser, plus a route-selected technology inspection step that chooses built-in parsers or a project-owned custom adapter from repository facts.
- Upgraded the embedded Agent Graph runtime to 0.2.5 and isolated managed in-process actions with deterministic resource cleanup.
- Added configurable package asset delivery through bundled files, optional workspace processors, explicit Git raw URLs, or intentional omission with diagnostics.
- Improved prose structure validation, multi-source Review recovery, compact receipts, debug traces, and deterministic status routing for long-running knowledge workflows.
- Published the Go and Rush extractors as independent community packages without making them mandatory Context CLI runtime dependencies.

## 0.6.3 - 2026-08-17

- Upgraded the embedded Agent Graph runtime to 0.2.4.
- Added reproducible CI for Node.js 20 and 24 with the complete Context end-to-end gate.
- Added release-driven, OIDC-based npm publishing for the five public Context packages.
- Added deterministic release preparation and npm package auditing based on the existing dist packaging contract.
- Removed an unused native Tree-sitter development dependency so clean Linux installs use the shipped WASM runtime on every supported Node.js version.
- Added community contribution, support, security, issue, pull-request, dependency-update, and release-note configuration.
