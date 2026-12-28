# Architecture

`bes-lyrics` is a Git repository of song files plus the TypeScript tooling that
keeps them consistent. GitHub Actions does the rest: it checks every pull
request, writes metadata back to it, and after a merge ships the songs to
ProPresenter and to the PDF songbook.

```mermaid
flowchart LR
    E["Edit a song<br/>verified/ or leadsheets/"] --> PR["Pull request"]
    PR --> B["Build<br/>npm run build:ci"]
    B -- pass --> M["AutoUpdateMeta bot<br/>npm run meta:ci"]
    M -- "commit to the PR" --> PR
    PR -- merge --> MAIN["main"]
    MAIN -- "verified/** changed" --> D["deploy_to_gdrive.yml<br/>bes-propres7-migrator"]
    D --> PP["Google Drive → presentation Mac<br/>ProPresenter 7"]
    MAIN -- "worship lead sheets changed" --> S["latex_songbook_release.yml<br/>XeLaTeX"]
    S --> PDF["GitHub Release + Google Drive<br/>PDF songbook"]
```

## Songs as data

`src/songParser.ts` parses a song file into a `SongAST`: title, metadata,
sequence and a map of sections. `src/songPrinter.ts` prints a `SongAST` back to
text in canonical form. Everything else is built on this round trip:

- the [Prettier plugin](../src/prettier-bes-txt-plugin/index.ts) formats `.txt`
  files by parsing and reprinting them;
- the reprocessors parse, transform and reprint;
- the validators parse and assert;
- the lead-sheet converter turns a parsed song into LaTeX.

Parsing and printing also fill in what is derivable. Parsing generates a missing
`id` with `short-uuid`. Printing recomputes `contentHash` from the printed song
without its title metadata, so the hash is the same whether or not the input was
formatted, and a chorded lead sheet and its chord-free song have different
hashes.

## The checks

`npm run build:ci` runs on every pull request, and a failure blocks the merge.

| Step                     | Script                           | Rejects                                                                                                                                                                                                                                                                                                         |
| ------------------------ | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lint                     | `lint`                           | ESLint warnings or errors in the TypeScript tooling                                                                                                                                                                                                                                                             |
| Types                    | `typecheck`                      | TypeScript errors anywhere in the tooling, which the scripts' runner, `tsx`, would otherwise skip because it only transpiles                                                                                                                                                                                    |
| Formatting               | `lint:format`                    | `README.md`, `docs/`, `deploy/` or TypeScript not formatted by Prettier, which `npm run format` fixes                                                                                                                                                                                                           |
| Tests                    | `test:ci`                        | Parser, printer, validator and converter regressions; a song in the library that formats differently on a second pass, or a lead sheet whose TeX leaves an environment open; coverage of `src/` below its floor; docs whose links, example song, allowed characters or section markers no longer match the code |
| File types               | `verify:file-extensions`         | Anything other than `.txt` in `verified/`                                                                                                                                                                                                                                                                       |
| Unique IDs               | `verify:uniqueness-of-ids`       | A song without an `id`, or two songs with the same one                                                                                                                                                                                                                                                          |
| Unique file names        | `verify:uniqueness-of-filenames` | Two songs in `verified/` (even in different subfolders) whose file names match after Unicode `NFC` normalization and case folding, because ProPresenter flattens all subfolders into one library                                                                                                                |
| Lead sheets              | `verify:leadsheets`              | Chords in `verified/`; invalid chords; a lead sheet without chords, with an unknown or duplicate `id`, or whose metadata, sequence, section order or chord-free lyrics differ from its song                                                                                                                     |
| Characters and structure | `verify`                         | Characters outside the [allowed set](song-format.md#allowed-characters) in a file name or song, and every [format](song-format.md) rule: missing title or sequence, unknown markers, sections missing from the sequence or vice versa, non-consecutive numbering                                                |

These checks cover `verified/` and `leadsheets/`. `candidates/` is not checked
on CI.

`npm run verify:propresenter` is advisory; see
[ProPresenter preview](#propresenter-preview).

Some checks run only on demand, because they need judgement:

| Script               | Reports                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verify:similarity`  | Pairs of songs whose lyrics are more than 65% similar, comparing candidates with each other, candidates with verified songs, and verified songs with each other. `verify:similarity:mv` replaces the verified song with the candidate and `verify:similarity:rm` deletes the candidate; both compare only candidates with verified songs and never change a verified song on their own, and `:mv` leaves in place candidates that duplicate the same verified song. |
| `dictionary:analyze` | Words the Romanian dictionary (plus `custom-dictionary_ro.txt`) does not know. It is not reliable enough to block; `dictionary:update` adds the reported words to the custom dictionary.                                                                                                                                                                                                                                                                            |

## The metadata bot

When `Build` passes, the `AutoUpdateMeta` job runs `npm run meta:ci` on the pull
request branch and commits any changes as
`[Bot] I have added all of the meta information…`:

1. `reprocess:content` normalizes text, fills the default group `version` when
   left unset (`*`) in group folders (`cor_mixt`, `cor_barbatesc`, `fanfara`,
   `grupe_scoala_duminicala`), and reprints each song, which assigns missing
   IDs: `ş`/`ţ` → `ș`/`ț`, `"` → `”`, `'` → `’`, `…` → `...`, double spaces,
   `nici o` → `nicio`, `Cristos` → `Hristos`, capitalized divine names
   (`Domnul`, `Isus`, `Mesia`, …), and Windows line endings.
2. `reprocess:filename` renames each file after its metadata (see
   [Song format](song-format.md#title-and-metadata)). If a new name belongs to
   another song in any subfolder, or two songs would get the same normalized
   file name, it renames nothing and fails, naming the songs whose metadata must
   differ.
3. `verify:uniqueness-of-filenames` confirms no duplicate basenames remain
   across `verified/`.
4. `verify` checks characters and structure again.
5. `format` reprints every song and lead sheet through the Prettier plugin,
   refreshing content hashes.
6. `verify:leadsheets` confirms the lead sheets still match their songs.

If the bot commits anything, it runs the whole `npm run build:ci` on that commit
before pushing it, because its push does not start the required checks. GitHub
lists a `CI & Auto Scripts` run for the bot's commit as waiting for approval;
approving it under the pull request's checks runs `Build` and `AutoUpdateMeta`
on that commit too. Pull the bot's commit before pushing more changes to the
same branch.

## ProPresenter preview

`propresenter_preview.yml` converts the whole library on every pull request with
the same converter commit as the deploy, so a song that would break the deploy
shows up before the merge. It is a separate workflow and must not become a
required check: it stops neither `Build` nor the metadata bot. It works for
forks, because it uses no secrets, never connects to Google Drive and uploads
nothing.

`npm run verify:propresenter` does the work, in two steps:

1. It checks the committed title metadata of each song. The `id` must be present
   and unique, and `contentHash` must equal the hash `src/songPrinter.ts`
   computes, because the deploy finds changed songs by these two values. A song
   the bot has not processed yet therefore fails; wait for the bot's commit and
   approve its run, or run `npm run meta:ci` yourself.
2. It runs the converter's `convert:local` into a new temporary folder, which it
   deletes afterwards. The converter must succeed and write one timestamped
   folder with one non-empty `.pro` per song, no other files, and a
   `manifest.json` listing each song once with its file name, `id` and
   `contentHash`. If the converter fails, the command prints the end of its
   output and hides lines that contain a line of lyrics.

It does not compare the contents of the `.pro` files.

To run it locally, check out the converter at the pinned commit in an empty
directory, then pass that directory (the default is `../bes-propres7-migrator`):

```sh
migrator="$(mktemp -d)"
git clone https://github.com/ioanlucut/bes-propres7-migrator.git "$migrator"
git -C "$migrator" checkout ebe53cf9df08ae9d1b7fb285724a6becbf456340
(cd "$migrator" && npm ci)
npm run verify:propresenter -- "$migrator"
```

### The converter version

`deploy_to_gdrive.yml` and `propresenter_preview.yml` use the same converter
commit, so changes to the converter's `main` reach production only when the pin
moves.

Current pin: `ebe53cf9df08ae9d1b7fb285724a6becbf456340`

To move it, change these four places in one pull request;
`src/workflows.spec.ts` fails when they differ:

- `ref` in `deploy_to_gdrive.yml`;
- `ref` in `propresenter_preview.yml`;
- the current pin above;
- the `git checkout` command in [ProPresenter preview](#propresenter-preview).

To roll back, restore the previous commit in the same places.

The first pin, which stays recorded here when the current one moves, was
`ebe53cf9df08ae9d1b7fb285724a6becbf456340`: the log of
[deploy run 51930297678](https://github.com/ioanlucut/bes-lyrics/actions/runs/51930297678)
shows that this commit was checked out and deployed successfully.

## ProPresenter export

`npm run export:propresenter` writes the whole library as one JSON file, the
[song bundle](https://github.com/ioanlucut/bes-propres7-migrator/blob/34c8443f66bd4f6a7ffa344a2ea41f592a15486f/docs/deploy-command.md#song-bundle)
that the converter's `deploy` command reads. No workflow uses it yet: the deploy
and the preview still read `verified/` directly.

```sh
npm run export:propresenter -- --output "$(mktemp -d)/bundle.json"
```

- `--output` is required. It must be an absolute path to a file that does not
  exist yet, in an existing folder outside this repository, so the result of an
  earlier run is never mistaken for a new one.
- It always reads all of `verified/`, even when `VERIFIED_DIR` names another
  folder, because the converter treats a song missing from the bundle as
  removed.
- It checks every song first and lists all problems. The file appears only when
  the whole library is valid; otherwise the exit code is `1` and nothing is
  written.

It rejects what `verify` and the first step of the
[ProPresenter preview](#propresenter-preview) reject, and also what the
converter does not accept: an `id` or `contentHash` that is repeated or not in
its own pair of braces, an `id` that is not a short UUID, a hash of only zeros,
file names that differ only in case or Unicode composition, and `{`, `}` or a
digit right after a letter with diacritics or a quote in the lyrics.

Songs, sections and sequences keep their order, split sections such as `v1.1`
stay separate, and the text, `id` and `contentHash` are written as they are in
the song file. Nothing is generated or corrected; `npm run meta:ci` does that.

### Presentation settings

[`deploy/propresenter.json`](../deploy/propresenter.json) holds how BES songs
look and are labelled: arrangement name, CCLI details, font, slide size,
category and the macro of the first slide. It repeats the settings in the
converter's `runner.ts`, which the deploy still uses, so until the deploy reads
this file, change both. The converter documents
[every field](https://github.com/ioanlucut/bes-propres7-migrator/blob/34c8443f66bd4f6a7ffa344a2ea41f592a15486f/docs/deploy-command.md#presentation-config).

- `"current"` and `{year}` become the year of the run in the time zone `TZ`,
  which must be `Europe/Bucharest`.
- `fontConfig` does not change the header of the slide text (RTF). The converter
  fixes that to `CMGSans-BoldCAPS`, 60 pt, bold and white, although the
  configured font is `CMGSans-BoldCnCAPS`, 58 pt.
- The file holds no credentials and no paths.

To convert the library without Google Drive, use a converter checkout that has
the `deploy` command, which the [pinned commit](#the-converter-version) does not
have yet:

```sh
bundle="$(mktemp -d)/bundle.json"
config="$PWD/deploy/propresenter.json"
npm run export:propresenter -- --output "$bundle"
(cd "$migrator" && TZ=Europe/Bucharest npm run deploy -- \
  --input "$bundle" --config "$config" --out-dir "$(mktemp -d)" --target local)
```

## Workflows

| Workflow                                                                        | Trigger                                                                                                                                                        | What it does                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`ci.yml`](../.github/workflows/ci.yml)                                         | Pull request                                                                                                                                                   | `Build` on the pull request merged into `main`, then `AutoUpdateMeta` on its branch. `AutoUpdateMeta` skips pull requests from forks, which the workflow token cannot push to.                                                                                                                   |
| [`propresenter_preview.yml`](../.github/workflows/propresenter_preview.yml)     | Pull request                                                                                                                                                   | Advisory: converts every song with the deploy's converter and checks the result; see [ProPresenter preview](#propresenter-preview).                                                                                                                                                              |
| [`deploy_to_gdrive.yml`](../.github/workflows/deploy_to_gdrive.yml)             | Push to `main` touching `verified/**`, or manual run                                                                                                           | Checks out [`bes-propres7-migrator`](https://github.com/ioanlucut/bes-propres7-migrator) at a [pinned commit](#the-converter-version) and runs `convert:remote`, which builds `.pro` files and uploads new, changed or renamed songs to Google Drive. The manual run can force a full re-deploy. |
| [`latex_songbook_release.yml`](../.github/workflows/latex_songbook_release.yml) | Push to `main` touching the same paths as `songbook_build.yml`                                                                                                 | Builds the PDF with `songbook_build.yml`, publishes it as a `BES_Songbook_<date>` release and uploads it to Google Drive.                                                                                                                                                                        |
| [`songbook_build.yml`](../.github/workflows/songbook_build.yml)                 | Pull request touching the worship lead sheets, `LaTeX/songbook/**`, the converter, parser or chord code, or the songbook workflows; also called by the release | Converts the lead sheets to LaTeX, compiles the PDF with XeLaTeX and keeps it as the `bes-songbook` artifact for 14 days, so a pull request shows whether the songbook still compiles before it merges.                                                                                          |
| [`latex_conduct_release.yml`](../.github/workflows/latex_conduct_release.yml)   | Push to `main` touching `LaTeX/conduct/**`                                                                                                                     | Compiles the projection team's code of conduct and publishes it the same way.                                                                                                                                                                                                                    |
| [`claude.yml`](../.github/workflows/claude.yml)                                 | A comment mentioning `@claude`                                                                                                                                 | Runs a Claude review or task on the issue or pull request.                                                                                                                                                                                                                                       |

Every workflow declares the permissions it needs, and the repository's default
workflow token is read-only. Actions are pinned to commit SHAs.
[Dependabot](../.github/dependabot.yml) proposes npm and Actions updates once a
month, minor and patch versions grouped into one pull request, and keeps `chalk`
and `p-map` on their current majors as `.ncurc.json` does.

## Related repositories

- [`bes-propres7-migrator`](https://github.com/ioanlucut/bes-propres7-migrator)
  owns everything after `verified/`: the ProPresenter format, incremental
  deploys and the presentation Mac sync.
- [`bes-lyrics-parser`](https://github.com/ioanlucut/bes-lyrics-parser)
  (private) scrapes Resurse Creștine into `out/resurse_crestine/`, which the
  import scripts read from a sibling checkout (`../bes-lyrics-parser`).
