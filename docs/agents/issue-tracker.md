# Issue tracker

Use GitHub Issues in deniskelin/MintyFlow via the gh CLI.

- Create issues with `gh issue create`.
- Read issues with `gh issue view`.
- List issues with `gh issue list`.
- Use native GitHub sub-issues and dependencies.
- Manage labels with `gh issue edit`.
- Comment before closing an issue.
- Publish specifications as GitHub issues.
- Verify the target repository before creating issues.
- Before starting an issue, read its comments and linked PRs/commits and verify the acceptance criteria against the current code: the body and checkboxes may lag behind what already shipped.
- If only manual verification remains after the feature shipped, do not re-implement it: cover what can be automated, document the manual step explicitly, and note it in the PR.
- When a PR closes an issue, update or tick the acceptance checkboxes and leave a short comment about what shipped.

## Pull requests as a triage surface

PRs as a request surface: no.

## Wayfinding

Use a parent issue labelled `wayfinder:map`.
Track individual tasks as sub-issues.
Respect blocking dependencies and assign claimed tasks.
Record resolved decisions in the parent issue.
