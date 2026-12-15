---
id: procedure.knowledge-updates
kind: procedure
mediaType: text/markdown
---

# Update existing knowledge

Use the same Context conversation and the current workspace. Identify whether
this is a continuation, an adjustment to the current task, a correction to one
page, or an independent task. An old Route does not incorporate a new request.
For explicit workspace preparation, Git commit or historical restoration, use
[prepare](workspace-prepare.md), [commit](workspace-commit.md) or
[restore](workspace-restore.md); these Agent-led operations do not automatically
start production. Otherwise, do not start an independent task while another remains: explain what is saved
and unfinished, and obtain the user's choice to finish or roll back the current
work. Do not delete runtime files to simulate rollback.

For an unambiguous page correction, use `context revise "<path or title>"
--instruction "<correction>" --format json`. Context supplies the existing text
and continues through Review and delivery. Expression-only changes need no
source capture or Parser. Preserve prior confirmed contributions; distinguish
actual behavior, a confirmed decision, and a proposal that is not implemented.

## Keep planning local to the change

Same-repository originals use `repo-content.yaml` rather than another capture.
For editing/registering them, use the `context-repo-content` Skill without
starting production. An explicitly requested source update can select
`repo-content:<entry-id>` in its confirmed requirement and update scope. The
prepared update includes current local changes and chapter impact candidates.
Docs compare cited regions; Skills compare the whole owning Skill directory,
including untracked additions. Missing historical objects are unknown, not an
empty diff. Inspect/edit does not advance references; delivery or an explicit
no-impact outcome settles the selected scope. Historical locators always store
the real repository path at the cited commit, not today's registration path.

External associations in `imports.yaml` are entrances, not recorded evidence:
they create no `references[]` and no review hints, and the CLI never checks
their versions. When the user asks to update or check external associations,
use existing authorized Host tools (for example `git ls-remote`, a package
manager or a web read) to observe each selected entry's current version and
compare it with its optional `version`. If it differs, read only what the
linked articles rely on, report whether they need revision and update
`version` once settled. Unreachable, unauthorized or failed checks are
"version unknown": report them, keep `version` unchanged, and never treat them
as changed. When an article's conclusion must trace or track external content,
register the needed part as a source and capture it; do not cite the
association itself as evidence.

Before starting production, compare the proposed content with the workspace's
reader purpose. For clearly unrelated anecdotes or personal rankings, briefly
recommend leaving them out of the formal manual or saving them separately because
they can dilute useful retrieval. Attribution alone does not make content relevant.
This is advice, not a CLI gate: honor the user's informed choice without repeated
objections, while preserving subjective attribution and normal Review.

Registered repositories are not prerequisites for every new request. Restore only
sources needed to investigate or write the current task, including unchanged code
when its implementation needs checking. Notes, document-only work, wording edits
and navigation changes do not require unrelated checkouts. Retained article
references alone do not require restoring every referenced repository. Missing
material remains a gap; it must not be treated as investigated or permanently
excluded. Independent available material can proceed through planning and delivery.
For required code, use `context source recovery-plan <registered-name> --format json`.
Reuse a valid local checkout or obtain clone authorization for the returned pinned
version, then submit the decision using the returned recovery command and schema.
Do not restore all registered sources merely because a checkout is missing.

For one or two documents or a clearly bounded module, retain the useful planning
decision: add or revise which articles, and place them where readers expect them.
Do not expand this into a whole-workspace taxonomy, full navigation redesign or
multi-wave plan. Read related existing topics first and expand only as needed.
One module can contain several topics; scope and ambiguity, not source count,
determine how much investigation is useful.

Reuse an approved stage's plan for in-scope additions through its existing amendment
route. Keep completed work and unrelated pending investigation intact. If article
targets are already decided before approval, the preparation route supports a
known-task input to combine preparation and task creation. It still prepares
navigation and retains report confirmation; it is not a bypass for new source
authorization. Planning depth is an Agent judgment, not an additional CLI gate.

For broad work, distinguish the whole requested outcome, the current batch and
remaining capability families or document tasks. Entry-first knowledge should
locate a checked file/symbol or source section and a concrete next step; a module
name alone is not problem coverage. When merging or revising, preserve useful
existing detail rather than replacing it with lookup advice. Review checks the
promised reader task; task completion and navigation binding only describe the
declared articles, not semantic coverage of all source material.

## First-task intake budget

Before registration and capture, the Agent uses the user's task instructions and
reads batch metadata titles across the explicitly supplied document list. Lark
metadata requests accept at most 200 entries each, not 200 words or 200 documents
overall. H1/H2 may be reused only when metadata returns them without
body retrieval; Lark batch metadata returns titles, not headings. Batch failure
falls back to at most 10 unresolved document title lookups total, unless a shared
authentication failure makes those calls redundant. The Agent does not fetch
source bodies, outlines, images or attachments. Missing title metadata is
optional: preserve the original URL without falling back to body retrieval or
changing credentials. Resolve intent from the conversation; refine provisional
chapters and module boundaries from evidence after formal capture.

## Agent-planned writing order

Within the tasks available in the current Route, the Agent may choose a writing
order from the reader's needs and relationships between topics. There is no
fixed code-first or document-first rule. Prefer foundational concepts and shared
terminology before walkthroughs or summaries that benefit from them, when this
reduces rework. Independent topics can proceed without waiting; adjust the order
as writing progresses instead of maintaining a separate scheduling artifact.

This is an Agent working preference, not a new dependency or completion gate.
Do not add dependency fields, fetch extra material, or delay useful work merely
to establish an order. Keep current task boundaries, source permissions and
submission rules; do not pull future batches forward or change the CLI Route.

## Workspace versions and changelog

`package.json.version` is the workspace SemVer. At completed-scope delivery the
workflow asks the Agent to inspect formal changes and record an increasing version
with a concise changelog. Added modules or expanded material coverage increment
minor; corrections, existing-module updates, navigation and persistent status
changes increment patch. Major requires an explicit user instruction. Temporary
progress under `.tmp/` never causes a version increase.

Version recording runs at completed-scope delivery after Review, Close and package
configuration/template approval, before the final build. The record response
returns the next workspace Route, so no extra status call is needed. Build retries
reuse the recorded version when formal content is unchanged. If build preparation
or rendering fails and formal corrections are needed, `version inspect` returns
`reusable_version` for an untagged current entry. Before amending, read the
publication target's remote version using the distribution skill. An unpublished
preview may reuse its version with the complete iteration's title, changes and
triggers; preserve the original delivery description. Published content requires
an increasing version. A local build alone does not seal a version. Intermediate batches
do not each receive a version.

The workspace AGENTS.md and version-writing instructions require each entry's
details to stay within 1500 visible characters, including punctuation across the
title, changes, trigger descriptions and actor display name, excluding protocol
keys, version and date. The Agent compresses longer drafts before submission,
preserving main changes, impact and triggers instead of truncating text or splitting
the iteration into extra versions. This is an Agent writing rule, not a prose-quality
CLI gate.

`context version inspect --format json` returns changed paths and a digest. The
coordinator submits `context version record --input <file> --format json` with:

```yaml
expected_digest: "<digest returned by inspect>"
version: 0.2.0
title: Add module recovery guidance
changes:
  - Document recovery conditions and the supported retry flow.
triggers:
  - kind: module
    description: Additional module material requested in this iteration.
actor:
  kind: lark
  name: Example User
```

`actor` is optional; omit it to use local Git `user.name` when configured. Use a
Lark display name only when explicitly known from the conversation. Amending an
unbuilt entry preserves its actor unless a replacement is explicitly supplied.
If neither the conversation nor Git identifies the user, omit the actor and
mention the missing identity in the delivery summary; never guess it. Trigger kinds
are `initial`, `note`, `sessions`, `mr`, `module`, `document`, `navigation`,
`repair`, `dist`, and `other`. Agent-written fields describe the actual diff and
conversation; they must not expose credentials, raw transcripts or private IDs.

The CLI updates `package.json`, `changelog.yaml` and generated `CHANGELOG.md` together.
`context version inspect --base <commit-or-tag> --format json` compares the actual
workspace files with Git, including untracked files. Without an explicit base it
uses the current version's `v<version>` tag when available, otherwise HEAD; HEAD
is not proof of publication. A workspace kept in a subdirectory of a larger
repository compares only that directory and defaults to HEAD, because the
repository's tags are not workspace versions. Review article bodies, assets, structure, navigation
and templates, not structure alone. Without Git, inspection reports local files.
A disposable `.tmp` checkpoint suppresses repeated recording in an uncommitted
iteration. Losing it does not lose knowledge or prove a new publication.

There are no root-level Context version/build/publication receipts to maintain.
Build freshness uses the existing local package cache. The CLI does not seal a
version merely because a preview was built. Before reusing a version, check the
actual publication target and Git tags; a published version requires an increase.
Replaying the same latest version and description returns `already-recorded`,
including after tagging. Resubmitting a different description for the latest
untagged version updates that description without changing its version or content
checkpoint. No additional flag is needed. If this session already published the
version, record a new version instead: the CLI protects tagged records but cannot
infer whether an untagged version was published by another tool.
To merge several unpublished intermediate versions into one entry, restore only
the version files (`package.json` version, `CHANGELOG.md`, `changelog.yaml`) to
the last published version and keep every knowledge change. Then run `version
inspect --base <that version's commit> --format json` and record one entry with
the returned digest and the same commit as `base_ref`. Never rewrite a version
already merged into the remote default branch (`merged_to`) or tagged; there is
no squash command.
Publication belongs to the installed distribution tool. Record remote receipts
in its configuration or the existing work summary, separately for each target.
A successful authorized commit/tag identifies the delivered source; never create
one automatically, and never treat Git success as platform publication success.

Website history is available at `changelog.html`: cards are newest first, the
latest three expanded and older cards collapsed. The History button beside the
theme switch and footer update timestamps link there. KB and LLMS outputs carry
the same workspace version and changelog.

## Customize the knowledge map at any time

For a knowledge-map-only change, use the existing `context task adjust
--input <file|-> --format json` action with `knowledge_map`. Supply its
current `expected_revision`, explicit `upsert` entries and `remove` keys. Each
entry retains its stable key, parent, title and order; optional targets use
article identity and section key. The current structure preview supplies those
identities. Read the persistent `src/knowledge-map.yaml`; use
`expected_revision: null` only when no knowledge map exists.
After adjustment, follow status to rebuild affected packages; once delivery has
finished, the Route records a patch version (`navigation` trigger) and builds,
without resuming production. This changes the
reading organization without capturing sources or rewriting approved prose.
Do not directly edit generated package navigation or use titles as identities.

Users can ask in conversation to move a topic, rename a directory, change order,
or organize the same articles for another reader task. Handle this during ongoing
production or after completion through the same adjustment; no active Indexer
task, source recapture or new mode choice is required. Finish or revoke active
worker assignments before changing the map. Preserve unrelated entries and page
identities. The map controls website navigation and LLMS organization together.
Mark a category entry `hidden: true` to keep its articles in packages and LLMS but
out of website navigation; they still count as placed.

For each new or changed article, the Agent decides whether to retain its current
placement, add another placement, move it, or create a warranted category. Check
these choices against the user's settled organization before structure approval
and delivery. New articles must be bound even if the map revision has not changed;
modifying a title alone is not a reason to change article identity. Never satisfy
coverage by mechanically placing every new page under an unrelated catch-all.
Build reports missing bindings for the Agent to resolve; it does not classify
content. Moving a menu entry does not change the article URL.

### Preserve established navigation intent

Before placing new knowledge, read the workspace's AGENTS.md, current
`src/knowledge-map.yaml`, existing overview pages and relevant category/article
bodies. Reuse any settled directory intent in the current plan. Establish what
each affected category helps readers do and why adjacent categories are separate;
do not infer this from labels alone. Read only affected branches and enough
neighboring content to distinguish them, not the entire library on every update.
If intent remains ambiguous, state the proposed interpretation in the plan.

Prefer, in order: revise an existing article; add a page to a matching category;
add a coherent child category; propose a top-level change only when existing
categories cannot serve a distinct, lasting reader need. Do not create a top-level
category merely because a source, repository, product, team or batch is new.
For example, a new assistant's usage guide, frontend integration and runtime
architecture can belong in existing usage, frontend and backend categories, with
cross-links for the shared product. Keep them together only when the site's
established organizing principle supports that choice.

In the work-start report or current plan, briefly state the affected articles'
intended placements and reused category intent. For proposed top-level additions,
renames, removals or changes of purpose, show the before/after tree, why reuse is
insufficient, affected existing pages and reading order. Present that change for
human review under `context.gate.top_level_directory` before applying it. This uses the existing report feedback where
available; do not add a new CLI state, schema field or routine per-article gate.
Explicit user approval of that concrete structure is sufficient; do not ask again.
General permission to write knowledge or organize batches is not approval to
change the site's top-level organization. If the need emerges after report
approval, update the same plan and ask about that structural change only; continue
independent work within the approved organization.

Before delivery, compare the resulting map with the approved plan: article
placement matches its main reader task, titles match the bodies, sibling ordering
is deliberate, and directories are neither empty nor accidental duplicates.
Honor the workspace's chosen directory depth and homogeneous sibling convention;
where it requires directory-only or article-only siblings, do not mix them.
Use an "Other" group last only for genuinely useful residual content, not to
avoid classification. Apply supported map adjustments through the current CLI
flow, retaining article identities and URLs. Record lasting category intent
briefly in the workspace AGENTS.md or existing organization guide; do not create
a separate taxonomy ledger or put planning instructions in reader articles.

### Reader tasks, names and reading order

Read the affected articles' bodies before changing their categories or titles.
Titles and outlines help locate material; they do not settle its main reader task.
During initial planning, keep names and placement provisional until the relevant
material supports them. Classify by the question the page primarily answers and
its intended reader, rather than its collection, source path or isolated words:

| Main reader task | Organizing emphasis |
| --- | --- |
| Understand a business process | Participants, rules, decisions and lifecycle |
| Understand an implementation | Components, data changes, calls and failure handling |
| Integrate or use a capability | Prerequisites, setup, contracts and usage |
| Diagnose or recover from a problem | Symptoms, checks, causes, actions and verification |

These distinctions guide placement, not a required set of top-level directories.
A page explaining retry scheduling and persistence belongs with its implementation;
a page explaining how to recover a stalled worker serves troubleshooting. The word
"retry" alone decides neither. Choose a primary home for a mixed page and link
related tasks without duplicating the same overview across categories.

Give each directory a concrete shared subject or reader task. At every parent,
keep its children either all directories or all articles. Place an overview in
the appropriate article group when the parent contains directories. Avoid empty
category scaffolding and chains of single-article directories that add no useful
choice. A residual "Other" group, when warranted, comes last; it must not absorb
articles whose purpose fits an existing group. Do not invent a fixed depth,
number of categories or page quota to make the tree look uniform.

Keep directory and article titles concise and specific to their actual subject.
Name the object and useful task, rather than enumerating every section heading.
For example, prefer "Client authentication" to "Client tokens, configuration,
requests, refresh and errors" when those sections all explain authentication.
Retain a platform or product name only when it distinguishes otherwise ambiguous
topics. Keep an existing accurate title when it already works; a necessary
technical name need not be shortened just to meet a word count.

The Agent manually arranges siblings for reading: a useful overview, prerequisites,
the main tasks or process sequence, then later maintenance and reference material
where applicable. Use a numbered list or ordered outline to review that proposal,
then assign explicit, distinct `order` values among siblings in the knowledge-map
adjustment, for example 10, 20 and 30. The list is an editing plan; persisted
`order` values determine navigation. Reordering YAML/JSON entries or changing the
plan's list order alone does not change the site. Paths, internal keys, alphabetical
order and source-file order are not substitutes for a reader sequence. Keep order
numbers out of titles. This navigation order is separate from the order in which
workers write their drafts.

For a long or compound page, inspect its content before suggesting a split or
merge. Keep one coherent task together, and separate independently useful tasks
only when their supported content warrants it. A long title or many headings
alone is insufficient. Preserve useful detail and links, and retain article IDs,
paths and unaffected sections when the reader task is unchanged. A navigation-only
change does not require a prose rewrite or file migration; changing its label does
not silently rename the approved article. Needed title or content revisions use
the existing revision and Review flow. Splits and merges use ordinary article
tasks, link repair and any explicit retirement after replacement content is
delivered. These are Agent editorial decisions, not new CLI checks or routine per-article
approval gates. Top-level changes follow the focused review described above.

## Edit one section or review part of a batch

The current approved-revision Route accepts either full `markdown` or explicit
`sections` edits. Use an existing `writing_context.current_sections` ID and an
ordered `content` list of `{ "markdown": "new text" }` and/or
`{ "program": "exact current program token" }`. Unchanged sections and the
selected section's source references remain intact. Use full Markdown when
changing structure, adding a page or when a section has no unambiguous ID.

To change a fragment's citations, include `references` alongside its `section_id`:
each entry supplies `source_ref` and `locator` (`path`, `start_line`, `end_line`).
Context computes the region fingerprint. This uses the same revision submission,
with at most five source files and eight regions per fragment. Full Markdown may include a
`sections` list of reference edits; local section edits may change content,
references, or both. Omission preserves citations; an empty list removes them.

For an optional check, append `--preview` to the current `action complete-current`
command with the same revision and input file. It validates and returns the
assembled page and previous text without accepting the edit. Submit the same
input without that flag to continue. A preview is not approval and does not make
a stale revision valid.

Review can approve checked pages while leaving repair pages pending. The report
shows current navigation, candidate changes and expected file paths. Its READ
progress is local to the browser. Enter revision notes in the article input,
then copy the plain notes back to the conversation or simply confirm there.
No review code is needed. Feedback alone leads to repair and an updated report;
explicit approval continues the workflow. If the user asks to fix the notes and
then proceed, verify the fix and approve only that authorized scope without
another question. A request to edit and show the result still waits for review.

The Agent uses the current resource's scoped JSON template, with explicit
candidate decisions or repairs containing candidate_id and instruction. The CLI
checks scope, content and displayed baseline before applying changes. Pending
instructions survive a session restart. Omit means durable exclusion, not repair.
Partial approval alone does not build.

When the user requests an earlier delivery, use the Route's `context run
--deliver` request. Independently approved pages can pass close/build while
pending candidates remain for Review or repair. Links to pending or missing
pages keep their necessary scope together. Source processing baselines advance
only after the entire update finishes. Failed builds retain the selected delivery
and pending work; repair the cause and follow the current Route.

## Acquire the selected change once

Use the host's existing Git, code-hosting or document tools and their installed
guidance. Context does not poll a platform, discover remote changes, or infer
that a merge request is merged. Reading an already selected source does not
require a new permission question when access was already authorized. Do not
change the user's checkout or fetch another repository without that scope.

For a branch or MR/PR, establish the repository, intended target branch, merge
state and actual fixed target commit. An unmerged proposal is not the current
mainline. A merge, squash or rebase can produce different commit identities;
use the target branch's actual result, not the feature branch SHA. Include
other intervening changes between the last processed version and the selected
target when they affect the registered modules. Reverts are real changes.

Use already available local Git objects to compare the selected module trees
and necessary diffs. A new repository commit with unchanged module trees can
be a no-knowledge-change conclusion. That conclusion must also account for any
new note or development context. If a baseline is unavailable after force push,
a shallow checkout or history cleanup, state that a complete old diff is
unavailable; compare current material with approved knowledge in the confirmed
scope. Do not claim no change because a Git command failed. A repeated MR may
still bring new relevant context; it does not justify moving the code baseline
backwards or summarizing unrelated commits as part of that MR.

For documents, a revision shortcut is valid only if the host actually exposes a
reliable version for the selected document and its needed images/attachments.
Otherwise read that selected document and resources. Keep the returned bytes
for the existing capture/import action; do not fetch them again as verification.
An unchanged body does not prove images are unchanged. Distinguish lack of
permission, deleted content, and moved content; a read failure is not permission
to retire a knowledge page. CLI status describes local acquisition only.

After the current source configuration and material identify the chosen fixed
versions, submit the update with `context update --input <file|-> --format json`.
Write ordinary YAML or JSON with the host's editor, without a generated wrapper
program. Input files belong under this workspace's `.tmp/`.

```yaml
scopes:
  - requirement_ref: reader-guide
    source_ref: repo:20260901/library
changes: The selected change adds one public option; inspect its explanation and examples.
```

`requirement_ref` is the existing requirement id. Omit `module_refs` for a whole
confirmed source scope. `processed_version` may be supplied to bind the exact
acquired commit or document content digest; otherwise Context captures it from
the existing local material. A supplied version must match that material.
Follow the returned Route. The candidate list is a conservative source match,
not a list of pages that must change. Read the actual change and current pages,
also checking additions that have no old page reference. The scope is complete
only after every required change is reviewed, closed and built, or after an
explicit conclusion that it needs no knowledge changes.

Moving a repository with `context source add repo --ref <sha>` only changes its
registration. When approved knowledge was processed at the previous commit, run
`context update --pending --format json`. Only pages whose cited text changed
become candidates, listed in `changed_references`; still inspect the change for
additions and shared dependencies before deciding. Other pages citing the source
are listed in `scope_pages` and can be revised in the same decision. Moved citations update their
locations when the update settles.

Before importing a `note`, read [note source preparation](note.md).
Before importing `sessions`, read [development summary preparation](sessions.md).
Choose the reference for the actual input; do not read both by default.

## Refresh several registered sources

When several registered sources move to newer versions together, size them
first and update them in batches, so each review covers related pages:

1. **Size read-only.** Before changing `sources/repo/index.yaml`, fetch only the
   target commits (`git ls-remote`, or `git fetch` with `--filter=blob:none` in a
   partial clone). Do not pull, check out or move any HEAD yet: a checkout that
   no longer matches its registered commit reports a changed source boundary.
   List each repository's changes with `git diff --name-status <processed>
   <target> -- <registered subpath>`, which compares trees without downloading
   file contents and prints full paths; do not use `--stat`, which downloads
   both versions of every changed file. Count official code and Markdown files,
   not tests, lock files, generated output (including run records such as
   workflow artifacts) or third-party directories. For documents, check their
   current revision; a `file` source whose local directory no longer exists
   cannot be refreshed, so report it instead of counting it as unchanged.
2. **Separate large repositories.** A monorepo, a large repository, or one with
   many relevant changed files (about 500 as a guide, or many new directories
   whose features need assessing) gets its own batch. This is a judgment, not a
   limit: a few new directories are assessed as uncited changes in their batch.
3. **Group the rest by requirement.** Each requirement in `src/indexers.yaml`
   whose sources changed forms one batch. A source shared by several
   requirements moves once, in one batch: put it with the requirement whose
   pages cite it most (`knowledge/structure.yaml` lists each page's citations),
   and list it in that update once per
   requirement that includes it. The update covers every page citing it
   whatever its requirement, but advances only the listed requirements; one
   left out stays pending and returns the same citations in another update. A
   requirement whose sources bring only citation changes or one to three pages
   joins the smallest batch instead of forming its own; mention it separately
   in the batch report. Across
   sources, split a batch above 30 pages by source: `module_refs` do not narrow
   the candidate pages of one source, so a smaller batch needs fewer sources. A
   single source above 30 pages uses `context run --deliver` to deliver checked
   pages in groups.
4. **Run one batch at a time.** Context keeps one active update. When a batch
   starts, fetch and check out its repositories at the target commits with the
   cited files' contents available (`--input` reads only what the checkout has,
   except that a partial clone downloads the processed commit's cited contents
   for history evidence; keep the processed commit available), move only this batch's
   registrations (`context source add repo` changing only `--ref`; register a
   checkout kept outside the workspace through a workspace-relative alias such
   as `.tmp/repo/<name>`, as `context source restore` does, not an absolute
   path that only exists on this machine), recapture its documents and upgrade
   its versioned file sources (see "Versioned external content and archived
   collections"), then start one `context update --input` listing all of the batch's `repo:`, `lark:` and `file:` scopes, each
   with its `requirement_ref`. Do not move later batches' registrations early.
   When another batch follows, add `more_batches: true` to the input: the
   batch is reviewed, closed and built as usual, but the Route does not ask for
   a workspace version, so the next batch can start right after the build.
   Leave it out of the last batch; its Route records the one version (and
   changelog entry) of the whole refresh. A standalone revision between batches
   also leaves its version to the last batch; `context status` shows
   `version_deferred` meanwhile, and an update without `more_batches` or
   `context version record` ends the deferral. When earlier batches were already
   committed and the workspace has no `v<version>` tag (for example a
   workspace inside a larger repository), the default comparison base is
   `HEAD` and would list only the last batch: run `context version inspect
   --base <commit before the first batch> --format json` and record with the
   same `base_ref`, or commit all batches after the version record.
5. **`--pending` only for one repository-only batch.** `context update
   --pending` covers repositories only and is a write: once it runs, the batch
   cannot be split with `--input` without rolling back. Use it only when the
   batch is every pending repository and has no documents.

The user or the workspace `AGENTS.md` may also ask for a corrections-only
update: correct what pages already say, add no features or topics the pages did
not cover, and avoid repeating the same detail across pages. In the
source-update decision, then leave `new_topics` empty, say in `scope_summary`
which uncited additions were left out, and put the rule into each revised
page's `instruction` so the writing step follows it.

## Update without cloning: read repositories through Sourcegraph

When a registered repository is also registered on a Sourcegraph site, Context
can read it over HTTP instead of from a checkout. Updates (`context update
--input` and `--pending`), revisions, submission checks, `verify` and `status`
then need no clone. The result is byte for byte the same: Context reads the raw
blob at the registered commit, checks it against its Git object id, and compares
commits with a names-only diff, so citations, `changed_references`, evidence
and `uncited_changes` match a local checkout. Writing new pages and parsing code
still need a local checkout, and so do `context source restore` and `ensure`.
Choose a remote mode only when the session exposes the Sourcegraph MCP (with
`authorize_cli`) or `SOURCEGRAPH_URL` and `SOURCEGRAPH_API_TOKEN` are set; a
host that offers only another read-only knowledge-source MCP keeps `local` and
reports the need for remote access to its operator.

Choose the mode with `CONTEXT_SOURCE_MODE` or `--source-mode` (the option wins):

| Mode | Behavior |
| --- | --- |
| `local` (default) | Checkouts only, exactly as before; Context sends no Sourcegraph request even when a site or token is configured. |
| `remote` | Every repository source is read from Sourcegraph. A repository it cannot serve is skipped: the update leaves that scope out (its processed version does not move), lists it in `skipped_sources` with the reason, and continues with the other scopes. |
| `auto` | Sourcegraph first, per repository; one the site cannot serve uses its local checkout, restored as usual when missing. Without a token, auto mode asks for authorization like remote mode instead of falling back. |

Sourcegraph can serve a repository when the site declares the remote-read
operations, the registered `git.remote` names the same code host and repository
as the Sourcegraph registration, one registered path group contains the whole
`subpath`, and the registered commit is readable. Commands that read remotely
say so: `context update` and `verify --format json` return `source_access`
(each repository's `access`, site, repository and commit, or the reason it was
skipped or read locally), and in `status` each such source has `access: remote`
instead of checkout advice. `ready` keeps describing the local checkout.
A repository outside the update's scope that remote mode cannot read is listed
in `skipped_sources` only; it is not offered in `expand_scope`. `context source
add repo --ref <sha>` checks the commit before registering it: in local mode
the checkout (or its origin, fetched once) must have it; in a remote mode
Sourcegraph must be able to read it, or a remote branch or tag must point at it
(then it is registered with an `info` that `context update --pending` can
prepare it). Otherwise the registration is refused; for an older commit no
branch or tag points at, rerun with `--allow-unverified-ref`.

**Authorization.** The Sourcegraph MCP server the Agent already uses is the only
configuration needed. When a command needs a token and has none, it returns a
`next_action` with `mcp_tool: authorize_cli`, once, at top level
(`source_authorization`); sources waiting for it are listed with
`reason_code: sourcegraph-authorization-required` and need no clone. Call that MCP tool once with
`client: "context"`, then run

```bash
context source sourcegraph-auth --code <code> --host <host> --format json
```

with the returned one-time `code` and `host` (the site's API root). The CLI
exchanges the code for a temporary read-only token, keeps it in
`.tmp/context-runtime/sourcegraph/token.json` (mode 600, never committed) and
reuses it for later commands in this workspace. Authorize again only when a
command asks for it again: after the token expired unused, was revoked, or
reached its maximum lifetime. Never print, copy or log the token. If
`authorize_cli` answers `TEMPORARY_TOKEN_LIMIT`, do not retry; run `context
source sourcegraph-auth --refused TEMPORARY_TOKEN_LIMIT --format json`, after
which remote mode skips repository sources and auto mode reads checkouts until
earlier temporary tokens expire or are revoked in the Sourcegraph user
settings. On a development machine or in CI, `SOURCEGRAPH_URL` and
`SOURCEGRAPH_API_TOKEN` take precedence and need no authorization; Sourcegraph
CLI login configuration is not read.

**Versions.** Only the registered commit decides whether a repository can be
read. When it is not readable yet, `status`, `verify`, revisions and an explicit
`update --input` report it and change nothing; `context update --pending` asks
Sourcegraph to prepare its content (when the site allows), waits a bounded time
and otherwise reports the job and the next step. Rate limits and full quotas
are reported, never retried in a loop. When only the processed commit is no
longer readable, the update still runs: history evidence is `unavailable` and
`uncited_changes` reports the comparison as unknown, as with a shallow checkout.
A site that cannot list directories still groups uncited changes but marks no
`new_directory`, and says so in the entry's `note`.

**Reading for writing.** For a source the CLI reads from Sourcegraph, size the
change with the Sourcegraph diff of the processed and registered commits, and
read or search code through the Sourcegraph MCP tools pinned to the registered
full commit; do not clone it for the update. A source read locally, a new page
and code parsing follow the checkout steps above. A read failure in remote mode
is never a citation change: `verify` reports those citations as not checked.

## Versioned external content and archived collections

Published content that another team versions, such as a documentation
repository, a released knowledge package or a released Skill, can be a `file`
source with an origin. Context never installs it: you install the exact version
as real files, Context checks the directory, records each file's fingerprint in
the snapshot and cites it like any local document.

```bash
context source add file <name> --layout tree \
  --local sources/<kind>/<name>@<version>[/<subdir>] \
  --origin-kind <kind> --origin-id <id> --origin-version <version> [--origin-url <url>]
```

- Install outside the workspace with the origin's own tool so it cannot write
  locks or tool configuration into the workspace, then copy the real files into
  `sources/<kind>/<name>@<version>/`. Do not link them. Registration adds
  `sources/<kind>/` to `.gitignore`; only the registry and the captured snapshot
  are committed. The registration output's `origin.install_hint` gives the
  command for known kinds (`git` is built in).
- `--layout tree` keeps folders and the images documents link to. Markdown is
  the default; add `--document-ext .json --document-ext .yaml` to cite small
  structured files as text. Images are kept as assets, not citations. A missing,
  oversized (over 5 MB), conflicting or out-of-source image is reported in
  `asset_gaps` and stays a link; capture continues. Choose the layout before
  articles cite the source: switching it later moves snapshot paths, so the
  citations need the same treatment as a renamed file.
- **Upgrade.** Compare the available version with `origin.version` (the
  registration output may give a `versions_command`). Same version: skip. A
  newer one: install it into a new `<name>@<new>` directory, rerun `source add
  file <name> --local <new dir> --origin-version <new>`, then capture. The
  snapshot fingerprints show which files changed; revise the pages citing them as
  for any document change, then delete the old version directory.
- **Restore.** In a fresh clone the install directory is absent. Capture then
  reports a deferred acquisition gap whose `next` is the install command for the
  registered version; install that exact version, not the latest.
- Register content as a source only when articles cite it. Content that readers
  only need to find stays an import.

To absorb a collection once instead of following it, register its folder with
`--layout tree`, capture it, write the author's own judgments as notes, and
produce articles. When the original is archived, run `context source add file
<name> --freeze`: the snapshot stays citable and capture no longer reads the
local path. `--unfreeze` allows capturing again.

## Save text without an external file

Use `context source import --input <file|-> --format json`:

```yaml
type: note
name: 20260907/decision-context.md
markdown: |
  # Decision context

  The selected discussion confirmed this exception for the stated situation.
  The implementation has not yet changed. Source: the discussion supplied here.
```

The body is saved directly under `sources/note/` or `sources/sessions/`; no
external `local`, capture, registry or second copy is required. Use a readable
semantic filename under an eight-digit date directory. Do not put a date, hash
or session id into the filename again. Keep the path for retries and later
edits. To revise an existing source, read it and pass its current `base_digest`
with the replacement Markdown. Distinct same-day material needs a distinct
semantic name, never a silent overwrite. `source list`, `source get` and
`source inspect` expose the actual source paths. Removal uses the existing
preview and exact plan digest, and refuses still-referenced text.

Saving alone does not start indexing. If the user only wants the source saved,
report its path and stop. For production, reuse the existing requirement:
put independent content in `target_scope`; put supporting material in
`evidence_source_scope` and ensure the selected Indexer's existing `read_scope`
covers it. Do not create a separate Markdown production target for a supporting
explanation of a code page. In the source-update decision, include its exact
`supporting_sources` on the affected page. Include that source's scope in this
update so completion can distinguish code from newly processed context.

## Development context accompanying a commit

Use `trace-session` only as this conditional source-preparation step. If the MR,
code and existing design already explain the relevant information, cite them.
Write a `sessions` source only when real, explicitly available development
context contains useful decisions, reasons or limits missing from those sources.
Do not fabricate discussion from a diff, search host session storage, ask for
nonessential history, or create an empty/skip report. This is only the code-related subcase. An authorized conversation summary
without an MR or commit is also `sessions`; see the sessions source guide.
Optional `changes` belongs in the source frontmatter, not knowledge headers.

Use the available merge date, or commit date for a pure commit, for the initial
directory; if unavailable or saving an unmerged discussion explicitly, use the
current collection date and explain the context. Do not query a platform just
for this date. Keep the path when later adding a reference or retrying another
day. One coherent change can share one summary; separate unrelated changes.

The shortest useful body is the real repository/MR/commit reference plus one
paragraph explaining what the code does not tell a later reader. Describe only
the actually associated commit subset. Omit a full change recap, transcript,
test log, session id and formal approval claim. Write confirmed decisions as
such, alternatives as alternatives, and unresolved proposals as unresolved.
Do not claim execution or tests that were not observed. The writing aid below
is optional; no section is mandatory:

```markdown
# <Change topic>

<Reference the actual repository and MR or concrete commits already available.>

<Explain the useful decision, reason or constraint absent from the code/design.
State its applicability and distinguish implemented behavior from a proposal.>
```

Late context can update a page even when the code version is already processed.
Reuse that fixed code version and current approved prose; do not restart Parser
merely because a summary arrived. Import once, then include the necessary
context with the same knowledge update. Saved context survives a failed build;
saving it does not mean its knowledge impact has been delivered.

## Optional correction of an upstream document

Local knowledge approval and fully managed execution do not authorize a remote
write. First determine whether the knowledge misunderstood correct source text,
a confirmed decision has not reached the source, or the conclusion is still
uncertain. The first needs only a local correction; the second can use a note
locally while an upstream change is considered; uncertainty is not a fact.

Present the exact document, affected passage, proposed before/after text, reason
and affected knowledge. Reuse existing authorization for that concrete edit;
otherwise ask for it. Before writing, read the affected passage again using the
host document tool. Adapt only within the authorized scope if another person
has edited it; ask again only when the requested change materially differs.

Execute with the host tool and read back the result. If the write result is
uncertain, read back before retrying an insertion. Only the actual returned
source text and resources may refresh its snapshot. Feed them into the same
local capture/update route; a note or proposed patch is not a remote snapshot.
If the remote edit succeeded but local build failed, resume local delivery;
do not repeat the remote edit. Explain remote and local outcomes separately.
Do not automatically delete an absorbed note, post comments, notify groups or
change permissions. Permission failure can leave a concrete suggestion for
the user without blocking an independently supported local correction.

## Import a document response already read by the host

For complete snapshots produced by `context source fetch lark`, use the optional
`snapshot_dir` form described in [Lark resource reuse](../manuals/guides/lark-resources.md#reuse-a-complete-planning-snapshot).
It reuses saved bodies and all captured resources without remote reads, retaining
their original capture time and source revision. The response-file form below
remains supported when the host supplies its own full document responses.

For a registered Lark source, retain the actual full JSON response from
`lark-cli docs +fetch` and each returned continuation page. Do not reconstruct a
response from a summary. Use the same source import command:

```yaml
type: lark
name: 20260907/guide
access_identity: user
response_files: [.tmp/guide-response.json]
media_files:
  actual-image-token: .tmp/downloaded-image.png
```

Only include real media tokens and downloaded files. Context runs the ordinary
capture normalization and resource checks on these bytes. It does not fetch the
provided document again; missing required resources follow existing capture
handling. Partial outline/section fragments cannot replace a full snapshot.
Use the identity that actually produced the response, not a credential fallback
chosen to bypass permissions. Subsequent local updates use the captured version
and the same Review/build route.

## Adjust or roll back current work

Read `context task adjust --schema --format yaml` for the source-adjustment
and knowledge-map input variants; no workspace or input file is required.
After restoring an unavailable source, follow the recovery result's
`next_action` to refresh the captured planning materials. Preparation can return
a new stage: use its paths and identity when resubmitting your plan. Restoring
the checkout alone does not replace an existing stage's captured material.

For an explicit same-task change to native Indexer source inputs, use
`context task adjust --input <file|-> --format json` with `scopes` containing the
selected `source_ref` and optional `module_refs`, plus an `instruction` explaining
the adjustment. It invalidates those old worksets and retains independent work.
Import the fixed replacement material before following the refreshed Route.
Do not execute the old batch payload. A local page correction still uses
`revise`; it is not a reason to invalidate an entire source.

For an independent task, complete the old Route unless the user chooses a
concrete rollback. Without an identifiable baseline or attribution of changes,
ask about that gap or offer completion; never guess original bytes. Prepare
`context task rollback --input <file|-> --format json` using:

```yaml
summary: Restore the selected page and discard unfinished follow-up drafts; keep other work.
discard_unfinished: true
files:
  - path: knowledge/guides/selected-page.md
    base_digest: sha256:<current-file-digest>
    content: |
      <exact recoverable original Markdown, not a newly generated replacement>
```

`files` contains only the explicitly selected reversions. `content: null` removes
an explicitly selected file that this task added; `base_digest: null` is for
restoring an absent file. Include changed sources/configuration/processed scopes
when they belong to the rollback. Leave unrelated and pre-existing edits alone.
An empty list only discards unfinished work and must not be described as undoing
already delivered pages. The preview shows actual before/after contents and
draft loss, including the open production stage: `production.effect` is
`discard-whole-task` (cleanup deletes the stage, its unfinished tasks and every
unsubmitted file in its working directory) or `keep` (only a page revision that
interrupted production is rolled back; production resumes unchanged).
`discarded_revision_delivery` lists pages of a requested partial delivery that
the rollback cancels. A production stage prepared after the rollback was applied
is not part of it and is kept. State this to the user. Once the user approves that exact scope, run the preview's apply
command with its plan digest. Then follow the rollback Route through close,
build and cleanup. A failed build retries delivery, not the already-applied
reversions. Begin the independent task only after cleanup succeeds.

A managed source can be explicitly renamed with `context source rename
"<note:... or sessions:...>" --name "YYYYMMDD/new-name.md" --format json` after
its active work is finished. Review the file/reference changes, then apply the
returned digest-bound command. Existing references move with it; the original
body is not copied into another source type. Follow status to refresh affected
knowledge structure and packages.

To move an approved page, use `context revise "<old path>" --move-to "<new path>"
--instruction "<requested move and content changes>" --format json`. The new
path may use another supported knowledge collection. The revision retains the page identity,
rebases outgoing links and updates incoming Markdown links at approval. A new
subject name alone only needs a title/content revision; do not create duplicate
pages. Changing a website group alone does not require moving or reclassifying an article.

### Restructure existing knowledge

Read the affected approved articles and current sources before deciding what to
keep, deepen, split, merge, retain as history or retire. Reuse the current plan
and remaining scope; a new article plan does not prove old content was preserved.
Work by reader task, not source or menu count.

For a split or merge, first approve destination content, then revise the original
and incoming links. Preserve useful details until their destination is available.
Same-page fragments use ordinary revision edits; cross-page work uses new/revision
tasks and explicit retirement. Finish each coherent batch's content and navigation
before delivery; inspect both new content and the old articles' disposition.

Preview approved-page retirement with `context task retire --input <file> --format json`:

This standalone retirement does not enter the article HTML Review. Apply
`context.gate.deletion_scope` to its target list; an already approved deletion
needs no second confirmation after the preview.

```yaml
reason: These reader tasks are now covered by the approved guide.
targets:
  - path: architecture/old-guide.md
    replacement: sop/current-guide.md
```

`replacement` is optional and must already be approved, outside the retirement set.
Use several targets for a batch. Read affected files and blockers, then execute
the returned digest-bound apply command within the user's authorization; do not
ask for another confirmation when that retirement is already authorized.
`context task retire --schema --format yaml` describes the input.

Retirement removes selected Markdown and structure entries together, updates
page-level incoming Markdown links to explicit replacements, and rebinds page
navigation or removes retired navigation targets while retaining groups. When the
replacement already has its own page entry, the retired entry is removed rather
than listed twice; it stays as a group only while it has children.
Repair fragment links explicitly first: the CLI cannot infer where a split moved
a paragraph. Without a replacement, repair incoming links before applying.
While a revision batch is active and not yet approved, the same command schedules
the retirement in that batch instead. Its preview lists the follow-up by the entry
that handles it: pages whose links to the retired page need updating (they join
the batch), navigation entries that will point to the replacement and keep their
label or be removed (adjust labels with `context task adjust` if needed), and
translations that become orphaned (the translation step removes them). The
retired page's own unfinished draft is dropped; the replacement may be a page new
in this batch. Nothing is deleted until the batch's final Review apply, which
computes the retirement on the final drafts in the same write as the approved
pages. Once a batch is approved, finish its delivery first; unfinished production
targeting a selected page must be finished or amended rather than discarded.

Follow status and the normal close/version/build flow before delivery. Sources
and shared assets are not deleted. The response provides a temporary restore
input for the existing rollback preview, including exact previous article,
structure and modified navigation/link bytes. Retain that input or a Git baseline
if restoration is needed after temporary cleanup. Retry an interrupted apply
with the same input and digest; never delete runtime files to recover. Later
conflicting edits require inspection instead of blind rollback.

Historical pages with continuing reader value should normally retain their
applicable version. Source read failure, shorter new text or a changed menu is
not sufficient reason to retire an article.
Retirement does not narrow the registered production scope. If the user also
excludes the underlying topic from future work, record that through the existing
requirements/exclusion flow rather than assuming file removal changes the goal.

### Adjust inputs while a local update is unfinished

`context task adjust --input <file> --format json` also applies to an active
approved-page revision or source-update queue. Keep `scopes` and `instruction`
explicit. First call without `refresh`; it authorizes replacing only those
inputs and blocks page completion while acquisition is pending. Import the
selected new material, then repeat with `refresh: true` to bind the actual local
versions and obtain the new Route. When every selected source is newly added to
the task and its material is already local (an imported document, or a repository
at the commit the delivered knowledge already uses), the first call completes the
adjustment and returns `adjusted` with `acquisition: already-available`; do not
repeat it. Do not submit the old revision. Current
prose and queued pages remain; an affected draft returns to writing/review.
An unrelated queued page does not revoke an unchanged current page's review.
If a page has already been applied, finish its close/build before changing its
inputs. Only the final completed scope advances its processed baseline.

For a source update, the adjustment keeps the citation results the update
already computed; it does not read the sources again. When those results came
from the local checkout rather than the source (for example, every citation of
a repository reported `unavailable` before its checkout was restored or moved),
discard the unfinished update as described in "Adjust or roll back current work"
and start `context update` again.

For several documents, `source import` also accepts a JSON/YAML array of the same
single-document inputs. Its receipt reports each zero-based input index and
success or error separately; a partial batch returns a nonzero exit code.
Keep successful sources and retry only failed entries. It does not fetch a
successful prefetched document again or roll back an unrelated saved note.

To add a new supporting source to an unfinished local revision, first save it
and include it in the current requirement's evidence scope and the selected
Indexer's read scope. Its `task adjust` scope also supplies the explicit
`requirement_ref`. This extends the current page's available sources and keeps
queued pages; it does not silently start another task or another Indexer.

### Revising material reused from another article

When a supporting article changes, revise the affected explanation using
`context revise`. Read the relevant approved text and, where needed, its original
sources. Keep direct source regions on the affected output fragments; do not
recreate an article dependency graph or copy facts and evidence IDs.

Revision section edits may supply `references` as `source_ref` plus a
`locator` containing `path`, `start_line`, and `end_line`. Context computes the
regional digest. Omitted references preserve the current fragment's citations;
an explicit empty list removes them, and deleting a fragment removes its
citations. Each fragment may cite at most five source files and eight regions. Register and
authorize new material before citing it, then follow normal Review, close and
build. Article links alone do not authorize reading new sources or prove a claim.

### Locating submitted references

Submission locators also accept `{path, heading}` or `{path, quote}` instead of
line numbers. Use exactly one form. A heading is the title text of an exact ATX heading
outside code fences in a Markdown source; a leading `##` marker is optional and,
when present, also selects the heading level; its region ends before the next
same-level or higher-level heading. A quote is an exact, unique, nonempty
substring (line endings are normalized). Ambiguous matches return candidate
line ranges. Both forms resolve against authorized captured text before hashing;
stored references still contain only `path`, `start_line` and `end_line`.
The per-fragment limits (five source files, eight regions) apply after
resolving and deduplicating positions.
