# Working on Envelope

## Launch for review

When asked to launch, run or review this app as it is (a local look; nothing is
being set up for a company), run these two lines from the checkout root
(the second with the version the first prints) and nothing else:

```sh
npm view @runeditrun/rer time dist-tags --json | node -e 'const p=JSON.parse(require("fs").readFileSync(0)),t=p.time,l=t[p["dist-tags"].latest];console.log(Object.keys(t).filter(v=>/^\d+\.\d+\.\d+$/.test(v)&&t[v]<=l&&Date.now()-Date.parse(t[v])>=6e5).sort((a,b)=>t[a]<t[b]?-1:1).pop())'
npx -y --cache .rer-home/npm @runeditrun/rer@VERSION dev
```

- It installs and sets up a fresh checkout by itself and prints progress; a
  first launch can take several minutes. Give the shell tool at least 10
  minutes. If the tool times out, run the same `rer dev` again: it resumes.
- Never run install, setup, reset or deploy for a review launch, and never ask
  for an email, port, password or answers file. These rules cover review
  launches only, not setting the seed up for a company.
- Give the owner the `RER_READY` address and the `RER_OPEN` link, and ask
  nothing. `RER_OPEN` is a credential: share it only with the owner, in this
  chat. Independently authored apps use their own declared sign-in flow.
- Stop the app with `rer dev --stop`. If a start is refused, the message names
  the cause and the next command: run that command.

Never install `rer` or change PATH for this. Every `rer` in this file means
`npx -y --cache .rer-home/npm @runeditrun/rer@VERSION`, run from the project folder (Node 22 or later;
with none, that is your first fix), so `rer dev` is that line followed by `dev`.
`VERSION` is one rer version for the whole session: the newest npm has listed for at least
10 minutes (for minutes after each publish, `@latest` can name a version npm cannot install yet).
Print it once with the first line of the launch block and write that number into every
command, as rer's own messages do.
A person who wants a bare `rer` can run `npx -y @runeditrun/rer cli install` themselves.

## Scope and commands

Read CONTRACT.md before changing behavior; ct owns its wording. It follows the
RER contract standard. ACCEPTANCE.md and docs/CLAIMS.md are generated from it:
never edit them by hand. After any CONTRACT.md change run the generator, then
`node src/base/contract-docs.mjs check`, and relock last. Rulings are in
RULINGS.md, history in CHANGELOG.md and contract sources, the large-local list
and the coverage and id maps in docs/contract/.

Lander-Regenerate: node src/base/contract-docs.mjs write
Lander-Regenerate: node scripts/edition-authoring/cli.mjs lock

This new seed contains only Base's technical foundation; every payroll
clause is missing. Do not add mock data, pretend features or provider fallbacks.
The app wears the owner-approved look (app pick A): build every screen from the
tokens and components named in docs/LOOK.md, and keep public/rer-theme.css
within Base's theme grammar (the installer reads it).

Pin the published `@runeditrun/rer` exactly at 0.2.143. There is no local CLI
copy. Public commands are `rer install`, `rer setup`, `rer dev`, `rer build`,
`rer verify`, `rer check`, `rer describe`, `rer export`, `rer import`,
`rer reset --yes` and `rer deploy`. For an owner installation use `rer install`,
then `rer setup --owner-email you@example.com` and `rer dev`; local mail is
silently suppressed and D1 state persists under `.wrangler/state`.

`src/base` and `src/modules` come from Base's foundation export; provenance is
in composition.lock.json and edition.json. Refresh Base through its exporter.
`node scripts/edition-authoring/cli.mjs lock` refreshes the source lock after
intentional edits. Keep native session checks, private settings and migrations.

The installed `/` is Base's Lobby. The static Run site entry is src/site/pages.ts,
and `/contract` uses Base's parser and renderer on root CONTRACT.md. Never
weaken validation. Run site deployment is gated by RUN_SITE_DEPLOY and remains
independent of Verify. Research and evidence belong outside this public repo.
Run only changed-area tests locally; Verify CI is the full wall. Never weaken a
test. Never print secrets, read ~/.env, or commit private settings or sign-in URLs.
