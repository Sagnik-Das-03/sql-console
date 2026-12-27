# SQL console

## Testing

- Try changes on a made-up sample database only, never on a real one such as
  Budget Tracker's.
- Automated tests run on temporary databases: `python -m pytest`.

## Branches

- `master` always holds a version that works. Don't commit to it directly: start
  a branch from it for each change, `feature/<name>`, `fix/<name>` or
  `docs/<name>`.
- When it is tested, push the branch and open a pull request to `master` that
  says what changed and how it was tested. Merge it only when the user says yes,
  with a merge commit (not squash or rebase).
  Keep the branch on GitHub; delete only the local one.
- Tag each checkpoint: after a merge that adds or fixes something the user
  would notice, put the next annotated tag on `master` and push it.
- Never rewrite or force-push what is on GitHub.
