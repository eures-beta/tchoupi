# AGENTS.md

## Tchoupi — branches et pull requests

Ces règles s’appliquent aux contributions Eures Beta. Les consignes Element ci-dessous restent la référence pour travailler dans le monorepo.

| Référence | Rôle |
| --- | --- |
| `main` | Branche héritée de Tchap. Sa tête peut être en retard sur la dernière publication stable. |
| `develop_tchap` | Branche de développement héritée de Tchap. |
| `eures-beta/tchoupi` | Branche par défaut et branche d’intégration de Tchoupi. Base de la première PR quand la pile est vide. |

### Suivre les versions stables de Tchap Web

**Base adoptée** — [`tchap-4.25.1`](https://github.com/tchapgouv/tchap-web-v4/releases/tag/tchap-4.25.1) au [commit `a82ad207`](https://github.com/tchapgouv/tchap-web-v4/commit/a82ad207c1d9bf18151d8cd9029ca40fca30fe94). La [PR historique](https://github.com/eures-beta/tchoupi/pull/5/commits) rassemble les huit premiers commits d’adaptation.

1. Lors de la première intervention de maintenance de chaque semaine et avant une livraison, consulter les [publications officielles](https://github.com/tchapgouv/tchap-web-v4/releases) du dépôt amont, toutes pages utiles comprises. Garder les publications hors brouillon et hors préversion dont le tag correspond exactement à `^tchap-[0-9]+\.[0-9]+\.[0-9]+$`. Retenir le plus grand triplet numérique (majeure, mineure, correctif). Une version `-rc.1` peut être publiée sans drapeau de préversion.
2. Recouper le résultat avec [Latest](https://github.com/tchapgouv/tchap-web-v4/releases/latest), les notes de version et le commit pointé par le tag amont. Vérifier que la base adoptée est ancêtre de la branche d’intégration et du nouveau tag. Si un tag a changé de SHA, si les sources divergent ou si la version recule, suspendre la mise à jour et expliquer l’écart. À version et SHA identiques, ne rien rejouer.
3. Pour une nouvelle stable, préparer une PR d’intégration revue par l’équipe quand la pile est vide. Partir d’une copie de `eures-beta/tchoupi` et y rebaser les seuls commits locaux depuis l’ancien tag sur le nouveau (`git rebase --onto <nouveau> <ancien>`). Contrôler les résolutions et comparer les séries avec `range-diff`. Ne jamais forcer la branche partagée ni modifier les branches héritées.
4. Sur une branche de travail issue de l’intégration inchangée, fusionner localement le nouveau tag en conservant les deux parents Git. Exiger un arbre identique au résultat du rebase, ce qui évite de publier deux fois les mêmes adaptations. Actualiser ensuite la base adoptée ci-dessus. Tester la construction web, la connexion au serveur dédié, le chiffrement et la restauration Synapse sur données fictives. Ouvrir une PR dédiée vers `eures-beta/tchoupi`, avec les deux tags, SHA, conflits et résultats. Conserver l’ascendance du tag lors de la fusion autorisée et la revérifier après celle-ci.

### Ouvrir une PR dans la pile unique

Sur demande explicite, suivre cette procédure propre à Eures Beta. Chaque changement passe par une PR avant intégration, y compris les premières adaptations d’une version amont.

1. Inventorier toutes les PR ouvertes de Tchoupi, brouillons compris. Lire la pile native GitHub et vérifier l’ordre, les bases et les SHA parents. Si une PR forme une fourche ou si la tête est ambiguë, résoudre la situation avant d’ouvrir un autre étage.
2. Partir du SHA de tête de la dernière PR et cibler **sa branche** dans la nouvelle PR. Quand aucune PR n’est ouverte, partir de `eures-beta/tchoupi` et la cibler. Nommer la branche `<login-github>/<sujet-en-kebab-case>`.
3. Relire le sommet et les SHA avant publication. Remplir en français le [modèle de PR commun Eures Beta](https://github.com/eures-beta/.github/blob/main/pull_request_template.md). Indiquer les tests réellement exécutés et les limites. Pour un changement visible, préciser le parcours et le résultat attendu avec des données fictives.
4. Dès le deuxième étage, créer la pile native avec les PR dans l’ordre du bas vers le haut. Pour les étages suivants, ajouter la nouvelle PR au sommet de cette même pile. Relire la pile sur GitHub et confirmer l’ordre, les bases, l’ascendance et que le diff de la nouvelle PR se limite à son propre changement.

Une ouverture ou une revue de PR exige un accord distinct pour toute fusion ou mise en production.

Instructions for AI coding agents working in this repository. Humans should read
[CONTRIBUTING.md](./CONTRIBUTING.md) and [code_style.md](./code_style.md) instead — this file summarises those and
adds the things that are easy to get wrong here.

## Repository layout

A pnpm + nx monorepo (`element-web-monorepo`). Workspaces are `apps/*`, `packages/*`, `modules` and `modules/*`.

| Path                                                                                                  | Contents                                                                                                      |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `apps/web`                                                                                            | The Element Web app. Also hosts view models (`src/viewmodels/`) and the Playwright e2e suite (`playwright/`). |
| `apps/desktop`                                                                                        | Element Desktop.                                                                                              |
| `packages/shared-components`                                                                          | Published UI component library, `@element-hq/web-shared-components`. New views go here.                       |
| `packages/module-api`, `packages/shared-utils`, `packages/shared-types`, `packages/playwright-common` | Published support packages.                                                                                   |
| `modules/*`                                                                                           | Optional runtime modules (banner, widget toggles, …).                                                         |
| `docs/`                                                                                               | VitePress docs site.                                                                                          |

There is **no** top-level `playwright/` directory; `docs/playwright.md` uses paths relative to `apps/web`.

## Commands

Run from the repo root unless stated otherwise.

| Task                                                   | Command                                           |
| ------------------------------------------------------ | ------------------------------------------------- |
| Full lint (types, format, js, styles, workflows, knip) | `pnpm lint`                                       |
| Format                                                 | `pnpm lint:fmt:fix`                               |
| Lint JS/TS                                             | `pnpm lint:js:fix`                                |
| Typecheck                                              | `pnpm -r --workspace-concurrency=1 lint:types`    |
| All unit tests                                         | `pnpm test:unit`                                  |
| Regenerate i18n strings                                | `pnpm i18n`                                       |
| Start the app                                          | `cd apps/web && pnpm start`                       |
| Storybook                                              | `cd packages/shared-components && pnpm storybook` |

Formatting is **oxfmt** and linting is **oxlint**. This repo does not use prettier or eslint — running prettier here
reformats files against the project style and reports failures that do not exist.

Run `pnpm i18n` after adding or changing any translated string.

## Running unit tests

All unit tests run on vitest. **The file path decides the vitest project.**

| Test file                                      | Runner           | Command                                                     |
| ---------------------------------------------- | ---------------- | ----------------------------------------------------------- |
| `apps/web/src/**/*.test.{ts,tsx}`              | vitest           | `pnpm vitest run <path>`                                    |
| `apps/web/src/**/*.test.browser.{ts,tsx}`      | vitest (browser) | `pnpm vitest run --project 'element-web (browser)' <path>`  |
| `packages/shared-components/src/**/*.test.tsx` | vitest           | `cd packages/shared-components && pnpm test:unit -- <path>` |

Notes:

- Write new tests as co-located vitest `*.test.ts(x)` next to the source file.
- Vitest runs with `globals: false`, so import `describe`, `it`, `expect` and friends explicitly.
- `packages/shared-components` is also a project in the root vitest config, but a root run of a path there includes its
  storybook project as well; use its own `test:unit` to run just the unit tests.
- "No test files found" means you picked the wrong project or path. It is not a pass.
- Prefer extending an existing test over adding a new file when covering a close variant of existing behaviour.

## Running e2e tests

Specs live in `apps/web/playwright/e2e`. See [docs/playwright.md](./docs/playwright.md) for the full guide.

```sh
cd apps/web && pnpm test:playwright playwright/e2e/<spec>.spec.ts --project=Chrome
```

- Requires a container runtime (Docker/Podman/Colima) for the homeserver testcontainers.
- On macOS, add `--ignore-snapshots`. Screenshot baselines are only committed for Linux, so comparisons fail locally.
- Update screenshot baselines with `pnpm test:playwright:screenshots <spec>` (again, no `--`). It runs the browser in the
  playwright-server Docker image, which CI matches, and writes the `-linux` baselines. Never pass `--update-snapshots`
  to plain `pnpm test:playwright` — that renders on the host and writes platform-suffixed baselines CI never uses.
- The config uses `reuseExistingServer: true`. Check `lsof -ti:8080` first; a stale dev server silently serves the
  tests. Port-bind errors are an infrastructure problem, not a test failure.
- Locate elements by role, label and accessible name, not CSS classes.
- Tag any test using `toMatchScreenshot` with `@screenshot`.

### Reviewing updated screenshots

Updated baselines are part of the diff and must be reviewed, not accepted blindly. Before committing any changed
`.png` under `apps/web/playwright/snapshots/` or `packages/shared-components/__vis__/`:

- Look at the image. Confirm every visible difference is one your change was meant to produce.
- Treat anything else as a regression until proven otherwise: shifted or clipped layout, changed spacing or font,
  missing or duplicated elements, a wrong theme, an untranslated or placeholder string, a loading or error state
  captured instead of the real content.
- Unrelated files changing baselines is a signal in itself — if a screenshot moved for a component you did not
  touch, find out why rather than committing it.
- Never regenerate baselines to make a failing test pass. A diff you cannot explain is a bug in the change.

## Writing UI code: MVVM

New UI follows MVVM. Full details in [docs/MVVM.md](./docs/MVVM.md); the shape for a feature `Foo`:

**View** — `packages/shared-components/src/<domain>/FooView/` containing `FooView.tsx`, `FooView.module.css`,
`FooView.test.tsx`, `FooView.stories.tsx` and `index.ts`. The view declares the contract:

```tsx
export interface FooViewSnapshot { title: string }
interface FooViewActions { setTitle: (title: string) => void }
export type FooViewModel = ViewModel<FooViewSnapshot, FooViewActions>;

export function FooView({ vm }: { vm: FooViewModel }): JSX.Element {
    const { title } = useViewModel(vm);
    ...
}
```

Views are dumb: they read the snapshot and call actions, nothing else. Develop them in Storybook.

**ViewModel** — `apps/web/src/viewmodels/<domain>/FooViewModel.ts`, a class extending `BaseViewModel` that implements
the interface from the view. `apps/web/src/components/viewmodels/` is the deprecated v1 location; do not add there.

Rules that are easy to miss:

- Define actions as arrow-function class properties (`public doThing = (): void => {}`) so `this` survives being
  passed as a callback.
- Use `this.snapshot.merge({ field })` for partial updates. `merge` already skips emitting when nothing changed, so
  do not add equality guards around it, and do not recompute the whole snapshot for one field.
- Track listeners and sub-view-models with `this.disposables.trackListener(...)` / `this.disposables.track(...)`.
- A non-MVVM function component owning a view model should create it with `useCreateAutoDisposedViewModel`; a class
  component creates it in `componentDidMount` and disposes it in `componentWillUnmount`.

Reference implementation: `packages/shared-components/src/room-list/RoomListSearchView/` with
`apps/web/src/viewmodels/room-list/RoomListSearchViewModel.ts`.

## Code style

Read [code_style.md](./code_style.md). The points most often missed:

- **Every new file needs a copyright header**, enforced by oxlint (`element-call/copyright-header`). Lint fails
  without it. Substitute the actual current year — check it rather than copying a year from another file — and leave
  headers on existing files alone:

    ```
    /*
    Copyright <current year> <copyright holder>

    SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
    Please see LICENSE in the repository root for full details.
    */
    ```

    The holder is `Element Creations Ltd.` **only for contributions made as part of Element**. An external
    contributor puts their own name or their company's there instead. Note that `oxlint --fix` inserts the Element
    line unconditionally, so external contributors should write the header by hand and check what the autofix added.

- TypeScript only, named exports only — avoid `export default`.
- 4-space indent, 120-column limit, double quotes, semicolons.
- Declare member visibility (`public`/`private`/`protected`) on class members.
- Avoid `any`; if unavoidable, comment why.
- Roughly one interface, class or enum per file, named after the file.
- Never mix cosmetic and functional changes.
- **Styles:** `apps/web` uses PostCSS (`res/css/**/_Component.pcss`, `mx_`-prefixed classes).
  `packages/shared-components` uses CSS modules (`Component.module.css`, semantic camelCase class names, no `mx_`
  prefix) imported as `styles`. Use Compound design tokens (`var(--cpd-color-…)`, `var(--cpd-space-…)`) for all values.
- Prefer Compound typography components over raw text elements, and `Flex`/`Box` from shared-components over raw
  flexbox markup.

## Comments

Keep comments short and relevant.

- Add TSDoc to exported types, functions, classes and components. Document a component's props.
- Inside a function, explain _why_, not line by line. Add a short overview before a non-obvious block.
- Use plain language matching the identifiers around the comment — no metaphors or CS jargon.
- When changing code, update the comments around it so they stay accurate.
- Any intentionally suppressed lint or type rule needs a nearby comment explaining why.

## Tests are required

- Every change needs unit tests, including features behind labs flags.
- New user-facing features need a "happy path" Playwright e2e test before leaving labs.
- Aim for ≥80% coverage on the diff; CI checks this. There is no `coverage` script at the root — generate the
  reports in the workspaces you touched, then compare from the root:

    ```sh
    pnpm test:unit --coverage                              # writes coverage/lcov.info
    pnpm coverage:diff                                     # from the root, needs diff_cover installed
    ```

## Commits

- Split the work into logically separate commits: one concern per commit. Keep refactors, formatting and behaviour
  changes in separate commits.
- Short imperative subject line, no conventional-commit prefix (`feat:`, `fix:`, …).
- Add a body only when it says something the diff does not; keep it to a line or two.

## Pull requests

- Don't open PR. This should be done by the human, not the agent.
