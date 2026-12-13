# Knowledge-source MCP

A knowledge-source MCP is a read-only service that the host configures for
remote reads of knowledge repositories and source code at a fixed commit. The
host chooses its endpoint, credentials and server name; this Skill does not.
Host supplements `source-mcp-*.md` in the same directory as this file, when
present, are read in the same batch.

## Contract

Every knowledge-source MCP offers the same operations. Use the connected tool
schema for exact names and fields; the host may prefix tool names (for example
`mcp__<server>__read`), so recognize the operation in the name rather than
depending on the server name.

| Operation | What it does |
| --- | --- |
| Locate | Identify one repository and one full commit; paths are repository-root-relative. |
| Search | Line-by-line RE2 search of file contents at that commit, optionally path-only. |
| Read | Read one file range; a default window is returned when no range is given. |
| Batch read | Read up to 10 file ranges at one commit under a shared budget. |
| Browse / resolve | List a directory; resolve a branch or tag to a full commit. |
| Evidence | Return the registered `references:` of knowledge files after the file body. |

Knowledge-source MCPs offer no commit history or blame. For a question such as
"who changed this last", say that it must be checked on the code platform; do
not infer authorship from file contents.

## Selecting a service

- Exactly one knowledge-source MCP is available: use it.
- More than one is available: follow the host preference.

When more than one knowledge-source MCP is available, prefer the `repo` + `revision` form unless a host supplement says otherwise.

- Do not switch services because of an error about one resource (unknown
  repository, uncovered path, missing file, unreadable commit, budget). Such an
  error describes the request or the repository, not the service; fix the
  request or qualify the gap.
- Switch only when a service is unreachable or its tool calls fail as a whole.
  Then try another available service once and say so in the answer.
- `CONTEXT_QUERY_ACCESS_MODE` keeps its meaning: `local` uses no MCP; `auto`
  reuses suitable local material, then a knowledge-source MCP; `remote` reads
  knowledge and code only through a knowledge-source MCP. There is no separate
  setting for choosing a service.

## Sourcegraph MCP (`repo` + `revision`)

Pass `repo` as the canonical `group/name` (not a URL) and `revision` as the full
40-character commit SHA. Paths are repository-root-relative, including a
registered module `subpath`.

`resolve` pins a branch once:

```json
{"repo":"acme/shop","revision":"main"}
```

`search` takes `pattern` (RE2, line by line, never a query language) and
optional `fixed_strings`, `ignore_case`, `glob` (an array of include patterns,
`!` to exclude), `paths` (an array of registered directories),
`max_lines_per_file`, `context_lines` and `output` (`content`, the default, or
`files` for matched paths only):

```json
{"repo":"acme/shop","revision":"<full-sha>","pattern":"createStore(","fixed_strings":true,"glob":["src/**/*.ts","!**/*.test.ts"],"max_lines_per_file":5}
```

Use `"output":"files"` only for path discovery, without `context_lines`:

```json
{"repo":"acme/knowledge","revision":"<full-sha>","pattern":"refund","ignore_case":true,"glob":["knowledge/**"],"output":"files"}
```

`read` takes `path` and optional `start_line` / `end_line`; without an end it
returns up to 500 lines from `start_line`:

```json
{"repo":"acme/shop","revision":"<full-sha>","path":"src/store/index.ts","start_line":40,"end_line":120}
```

`read_many` takes `files`, an array of 1-10 items processed in order with a
shared budget (1000 lines and 256 KiB per batch, 500 lines per item):

```json
{"repo":"acme/shop","revision":"<full-sha>","files":[{"path":"src/store/index.ts","start_line":1,"end_line":200},{"path":"src/store/cart.ts"}]}
```

`list` takes an optional directory `path`, `first` (1-1000) and `after`:

```json
{"repo":"acme/shop","revision":"<full-sha>","path":"src/store"}
```

### Batch results

A `read_many` envelope can succeed while items fail. Inspect every item's
`File` and `Error`: they may coexist, for example content cut short by the
batch budget with `READ_BUDGET_EXCEEDED`. Keep usable content and successful
siblings, and continue only necessary gaps from the returned `NextStartLine` or
with the failed request at the same SHA, in a smaller batch when the budget ran
out.

### Evidence

Recorded evidence may already be attached to ordinary `read` and `read_many`
answers when the connection enables plugins by default. When needed evidence
is absent, request it once with
`"plugins":[{"name":"context-evidence"}]`; for a nested workspace add
`"args":{"workspace_root":"<directory relative to the plugin root>"}`:

```json
{"repo":"acme/knowledge","revision":"<full-sha>","path":"knowledge/orders/refunds.md","plugins":[{"name":"context-evidence","args":{"workspace_root":"docs"}}]}
```

The evidence follows the file body as `references:`. When the plugin fails,
the original content is kept and diagnostics are appended; inspect them only
for an affected evidence gap. If the service rejects the `plugins` option,
retry the ordinary read once.

### Errors

On `INVALID_PATTERN` or `INVALID_GLOB`, correct the named parameter once. On
`REPOSITORY_NOT_FOUND`, look the repository up with `repositories` when its
registered name is uncertain; otherwise report that it is not registered. On a
path outside registered coverage, `list` the repository root and search inside
the covered directories. Do not poll `availability` or request preparation
without an actionable state change.
