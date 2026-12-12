# Tax News automation

IncomeTally checks official publications for the United States, United Kingdom, Germany, Poland, France, Spain, Italy, Portugal, and Sweden. Source endpoints and their allowed article paths are in `scripts/fetch-tax-news.py`. The collector records the authority and original publication time. It does not publish articles.

The SEO VM checks the sources every ten minutes. A separate editor service checks for ready work every five minutes and uses the Codex account linked to `SEO guy VM`. Drafting and factual verification run in separate ephemeral sessions. The editor records a skip or hold when a notice falls outside the site's scope or leaves a material point uncertain. The initial scan considers the last two days. Each article carries its official source links, publication date, legal status, and effective date when established.

The release service opens a PR with one article added to `src/content/news.json`. It verifies the changed file and exact preview commit, waits for GitHub CI and a successful Vercel preview, then merges that commit through the repository's normal Vercel integration. The job is published after Vercel reports successful production deployment and the live article returns its expected canonical metadata. The existing production IndexNow workflow submits the updated URLs.

A separate SEO VM service checks for published English articles that need translations every five minutes. It backfills the published collection and covers Polish, Spanish, Portuguese, French, Italian, German, Ukrainian, Swedish, Czech, and Greek. Each translation preserves the article's official citations and shares its legal status and dates. A separate model session verifies each batch before release. The translation PR changes only `src/content/news-translations.json`, passes the same CI and deployment checks, and verifies each localized page on the live site. English articles are available while their translations are in progress.

## Operating the runner

Run these commands as the service user on the SEO VM.

```bash
~/.local/bin/incometally-news status
systemctl --user status incometally-news.timer
systemctl --user status incometally-news-editor.timer
systemctl --user status incometally-news-translations.timer
journalctl --user -u incometally-news.service -n 50
journalctl --user -u incometally-news-editor.service -n 50
journalctl --user -u incometally-news-translations.service -n 50
node ~/.local/share/incometally-news/repo/scripts/run-news-translations.mjs status
```

`status` reports source counts, pending work, held items, and release PRs. Job state lives in `~/.local/state/incometally-news/state.json`. An interrupted editorial lease expires automatically. A held item stays in state with the reason. Review it against the original notice before publishing any correction.

After resolving an editorial hold, use `~/.local/bin/incometally-news retry-editorial <key>` to run both editorial passes again when the queue is idle. This command applies only to items that have not entered release.

The launcher is copied from `scripts/incometally-news`, and the user units come from `ops/news/`. The service checkout is `~/.local/share/incometally-news/repo` on the `main` branch. Set `CODEX_HOME` for the editor service in a local systemd drop-in to the SEO VM's signed-in Codex account home. The release service uses the VM's existing GitHub CLI credentials for the IncomeTally repository. For official PDF attachments the collector uses Poppler when available or an installed `pypdf` wheel at `~/.local/share/incometally-news/lib/pypdf.whl`.

Install the same local account drop-in for `incometally-news-translations.service`. Its state is `~/.local/state/incometally-news/translations.json`. Inspect validation failures with the translation status command. After correcting an editorial issue, run the script with `retry <job-key>` while holding the same `translations.lock` used by the service. Changes to the published English article make it eligible for a new translation job.

A manual `~/.local/bin/incometally-news tick` reads the feeds and prepares work without releasing it. To pause releases, stop `incometally-news.timer` in the user service manager. Stop `incometally-news-editor.timer` to pause scheduled drafting and verification.
