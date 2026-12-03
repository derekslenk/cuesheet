# Issue tracker: beads (bd)

Issues and specs for this repo live in beads. Use the `bd` CLI for all operations;
never `gh issue`, TodoWrite, or markdown TODO lists. Issue IDs look like `cuesheet-a5f.3`.

## Conventions

- **Create an issue**: `bd create --title="..." --description="..." --type=bug|feature|task|epic --priority=2 --labels=needs-triage`. Multi-line body: `--body-file -` with a heredoc. `--silent` prints only the new ID.
- **Read an issue**: `bd show <id>` (add `--json --include-comments` for the full record).
- **List issues**: `bd list --status=open`, filter with `--label <l>` (AND), `--label-any <l>`, `--type`, `--assignee`.
- **List children**: `bd show <id> --children`; blockers per child via `bd show <child>` or `bd blocked`.
- **Comment on an issue**: `bd comment <id> "..."` (or `--file`, `--stdin`).
- **Apply / remove labels**: `bd update <id> --add-label <name>` / `--remove-label <name>`. Labels are free-form; nothing to pre-create.
- **Close**: `bd close <id> --reason="..."`. Several at once: `bd close <id1> <id2>`.

Priority is 0–4 (0 = critical), never "high"/"medium"/"low". Do not run `bd edit`; it opens `$EDITOR`.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag. Use `gh pr view/comment/close` for those.)_

## When a skill says "publish to the issue tracker"

Create a beads issue with `bd create`.

## When a skill says "fetch the issue"

Run `bd show <id>`.

## Wayfinding operations

Used by `/wayfinder`; `/to-tickets` uses **Blocking** too. The **map** is one epic with **child** issues as tickets.

- **Map**: `bd create --type=epic --labels=wayfinder:map ...` holding the Destination / Notes / Decisions so far / Added so far / Not yet specified / Out of scope body.
- **Child ticket**: `bd create --parent=<map-id> --labels=wayfinder:<type> ...` (`research`/`prototype`/`grilling`/`task`). Children inherit the parent's labels unless `--no-inherit-labels`.
- **Blocking**: `bd dep add <child> <blocker>` (child depends on blocker). Unblocked when every blocker is closed; `bd blocked` lists the rest.
- **Frontier query**: `bd ready` already excludes blocked, deferred, and closed issues; narrow to the map with `bd show <map-id> --children` and skip any with an assignee. First in map order wins.
- **Claim**: `bd update <id> --claim`, the session's first write.
- **Resolve**: `bd comment <id> "<answer>"`, then `bd close <id>`, then append a context pointer to the map with `bd update <map-id> --append-notes "..."`.

Sync: run `bd dolt push --yes` at session close, right after `git push`, without asking. Create, claim and close issues as work happens; never ask for permission to use `bd`.
