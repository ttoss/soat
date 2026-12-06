# Track

Work in this repo lives in Track, Devanity's tracker, in the project `Naturali`
(`proj_K7NZnSBVm6Fifxfv`), with `naturali-ai/naturali.ai`, reached through the
Devanity MCP server. Follow the `devanity` skills it serves and naturali's
root `CLAUDE.md` § Track; add that repository to read it.

- Work through a task: the one you were given, the next one
  (`get-next-task`), or one you write (`create-task`) before changing anything.
- Open the pull request, name it with `add-task-reference` (`implements`),
  then enable auto-merge (squash) into the merge queue; the merge delivers the
  task.
- A naturali-engine task closes on `merged` unless it changes what the deployed runtime
  serves (`packages/server` or anything else the API serves): then on `api`,
  observable once the naturali bump that ships it deploys, so it depends on the
  open naturali-engine release task.
- A change that leaves anything to remove later (a shim, fallback or dual read,
  deprecated route or field, column or table kept a release, feature flag,
  migration-only path, workaround awaiting an upstream fix) files one removal
  task at handoff: the title names what goes; the brief lists the files,
  symbols, columns and tests to delete; it depends on what must happen first.
  The pull request names its id. It never closes before the code is gone.
