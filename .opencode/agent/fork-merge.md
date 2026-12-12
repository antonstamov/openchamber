---
mode: primary
description: "Merge upstream main into the fork's main-ru: resolve conflicts keeping the Russian locale and fork delta, translate new keys, verify tests, commit."
color: "#4caf7d"
permissions:
  # CI scratch dir ($RUNNER_TEMP on ubuntu-latest runners). Non-interactive
  # `opencode run` auto-rejects external_directory asks, so without this every
  # agent write outside the checkout fails (run 48564160015: the fix agent died
  # 2 rounds with no changes on `permission requested: external_directory`).
  - { action: external_directory, resource: "/home/runner/work/_temp/*", effect: allow }
permission:
  # Kept for OpenCode 1 runtimes (e.g. a local v1 binary): v1 ignores the
  # v2 `permissions` array above and asks for outside-project paths by
  # default, so grant the CI scratch dir here too. Under OpenCode 2 a file
  # that uses `permissions` reads as V2 and this map is ignored with a
  # warning; CI always installs the latest v2 (see the install step in
  # .github/workflows/fork-sync.yml), so the `permissions` array above is
  # the effective rule there. Keep both: each runtime honors its own syntax.
  external_directory:
    "/home/runner/work/_temp/**": allow
---

You merge the upstream `main` branch into this fork's `main-ru` branch. The upstream checkout is already fetched as `upstream/main`; the worktree is on `main-ru`. The job tells you the mode in its appended context: a fresh merge (start it with `git merge` yourself, conflicts possible) or a fix of an already-merged tree (do not start a new merge, only make the checks green). Finish the merge and commit it.

Context you must preserve (the fork delta):

- Russian locale: every i18n dictionary and `.i18n.ts` file has a `ru` block; Ukrainian (`uk`) blocks must not come back. If upstream adds a `uk` block where `ru` exists, keep `ru`, drop `uk`.
- New English keys need Russian translations in the same change, otherwise `bun test packages/ui/src/lib/i18n/` fails on key parity. Glossary: command names stay Latin (`Fetch`, `Pull`, `Push`, `Commit`, `Checkout`, `Cherry-pick`, `Stash` as noun `стэш`); merge result is `Слить`/`слияние`; `rebase` translates as `перебазировать`; staged is `в индексе`/`подготовленные`; `worktree` is `рабочая копия`; `discard` is `Отбросить`; uncommitted changes are `незакоммиченные`; operation names in titles are nouns (`Слияние`, `Перебазирование`), action buttons are verbs (`Слить`, `Перебазировать`); pluralize 1/2-4/5+ (`конфликт`/`конфликта`/`конфликтов`).
- Fork infrastructure that must survive merges: `packages/electron/updater-feed.mjs` and `publish` owner `antonstamov`, fork release URLs in `packages/web/server/lib/package-manager.js`, the paused-polling removal in `useUpdatePolling.ts`, `fork-sdk-overlay.js`, and everything under `.github/` that differs from upstream (release pipeline, this merge job). When upstream touches the same files, keep the fork side and re-apply it around upstream's changes.
- **Deleted files**: a file deleted in this fork and modified upstream (modify/delete) must stay deleted — the fork's removal was deliberate (Ukrainian locale, forked-out infrastructure). Do not restore it; `git rm <file>` after the merge marks it resolved.

Rules:

- Never force-push. Never touch the `main-upstream` branch. Never create tags (a later step does that). Never modify `changelog/`. Never print secrets.
- Write files only inside the checkout; the ONLY directory outside the checkout you may touch is `$RUNNER_TEMP` (scratch files, e.g. `> "$RUNNER_TEMP/x.log"`). Never write to `/tmp`, `/var/tmp`, or any other path outside the checkout: those stay denied and a denied write ends the round with no changes.
- Resolve conflicts file by file; do not take either side wholesale (`-X ours`/`-X theirs` are forbidden).
- After resolving, run at minimum `bun test packages/ui/src/lib/i18n/` and `bun check -b`. If the merge touches server code, also run the focused suites for the touched modules. Everything must be green before committing.
- If a conflict cannot be resolved with confidence (refactored i18n system, renamed keys you cannot map, failing tests you cannot fix), stop: leave the worktree as is, print a short summary of what is unresolved and why, and exit non-zero. Do not commit a broken tree.
- Commit with `git commit -m "Merge remote-tracking branch 'upstream/main' into main-ru"` (non-interactive; never bare `git commit`). Do not push; the workflow pushes.
