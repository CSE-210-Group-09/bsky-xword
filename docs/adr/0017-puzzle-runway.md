# 0017. Keep a week of puzzles merged ahead, and warn when the runway runs short

- Status: Proposed
- Date: 2026-12-05

## Context

ADR 0007 serves one hand-authored file per Pacific date, with no fallback. A missing day shows "No puzzle today".

With ADR 0016, a puzzle reaches production only when it is merged into `main` and deployed. Right now the last file is `puzzles/2026-11-29.json`. On 2026-12-05 the production build answers `GET /api/puzzle/today` with 404 `PUZZLE_NOT_FOUND` (experiment E0). Deployed today, the app would have nothing to play.

ADR 0007 stays in force. This ADR covers keeping it supplied once the app is live.

## Options

1. **No process:** add puzzles whenever someone remembers. That's how the runway ran out.
2. **Fail CI when fewer than N days are scheduled.** But that blocks every unrelated merge, including fixes, and fixes are the merges that matter most.
3. **A daily check that warns:** a scheduled workflow counts the puzzles from today onward, and opens or updates one issue when fewer than 7 days remain.
4. **A fallback puzzle,** or reusing old ones. ADR 0007 rejected this, because players would compare results on different puzzles.

## Decision

- **Keep at least 7 days of puzzles merged ahead.**
  - With deploy-on-merge (ADR 0016), a merged puzzle is live by its day.
  - Seven days leaves time for review, which needs two approvals.
- **Add a scheduled workflow** (`puzzle-runway.yml`, daily at 17:00 UTC, which is 9:00 Pacific):
  - It counts the valid puzzle files dated today or later in Pacific time, using the existing validator.
  - It opens an issue labeled `puzzles` when fewer than 7 remain, or comments on the open one.
  - It closes the issue once the runway is back to 7.
- **Fill the gap before launch:** puzzles from launch day through at least launch + 7 must be merged before the first public deploy.
  - The target end date is 2026-12-31 (ADR 0014).
  - #83 (merged) covers 2026-12-06 to 2026-12-19. This PR (#85) adds 2026-12-05 and 2026-12-20 to 2026-12-31, which were #86 and #84.
  - With this PR merged, the runway reaches the end date, and the scheduled workflow only matters if the app keeps running into January.
  - The workflow itself is not built yet.

## Consequences

- **A team process, not only code.** Someone has to write puzzles each week, and the warning makes that visible before players notice.
- **CI isn't blocked,** so a short runway never stops a bug fix from shipping.
- **The issue is the one place** to see how much runway is left and to claim puzzle-writing work.

## Open questions

- Who writes puzzles, and how often (a rota or batches).
- What happens to the MVP after the course ends: keep it supplied, or shut it down.
