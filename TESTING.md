# Take-home test suite: how to run it and how it works

Docs: [Test strategy](TEST-STRATEGY.md) · [Defects](DEFECTS.md) · [AI log](AI-LOG.md)

## Run it (on top of the app's own setup: Node from `.node-version`, Yarn 1)

```bash
yarn install                              # 1. app deps + cypress-axe/axe-core (added for the a11y spec)
yarn dev                                  # 2. terminal A: frontend :3000, API :3001
yarn cypress:run --browser electron       # 3. terminal B: whole suite headless (waits for both ports first)
yarn cypress:open                         # (optional) interactive runner
```

> **Browser note.** On the machine this was built on, Cypress 16.1.1 crashes with `* is not a valid URL` before any test runs in **Chrome 158 and Edge 158**. The same specs pass in Electron. It looks like a Cypress/Chromium-158 compatibility issue, so the suite targets Electron until Cypress ships a fix. Use `--browser chrome` with an older Chrome or a newer Cypress.

The shipped `cypress/tests` were moved out of the project (`~/rwa-original-tests`). Everything under `cypress/tests` is mine.

## Layout

| Path                                               | What                                                                                                                       |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `cypress/tests/api/graphql-schema.spec.ts`         | Schema contract (introspection diffed against the committed SDL with `findBreakingChanges`)                                |
| `cypress/tests/api/graphql-bankaccounts.spec.ts`   | Query and mutation happy paths with type/nullability shape checks, soft-delete semantics                                   |
| `cypress/tests/api/graphql-errors.spec.ts`         | No session, unknown field, missing args, wrong types, invalid values                                                       |
| `cypress/tests/api/graphql-authorization.spec.ts`  | Cross-user and anonymous delete, cross-user read (D1)                                                                      |
| `cypress/tests/api/rest-authorization.spec.ts`     | REST cross-user read and delete of a bank account (D4); password hash in /login and /checkAuth (D11); with controls        |
| `cypress/tests/api/rest-payments.spec.ts`          | Payment amounts stored and moved, whole dollars (control) and cents (D12)                                                  |
| `cypress/tests/ui/auth.spec.ts`                    | Failed sign-in, session is server-side, sign-out kills the session                                                         |
| `cypress/tests/ui/core-journey.spec.ts`            | Sign in → add bank account → pay → feed + balances; what a $10.50 payment shows the user (D12 + D13)                       |
| `cypress/tests/ui/bankaccounts-network.spec.ts`    | `cy.intercept`: alias by operationName, GraphQL error, network failure (D8, D9), real-response control                     |
| `cypress/tests/ui/cross-layer.spec.ts`             | UI write → GraphQL read; GraphQL seed → UI delete → GraphQL read                                                           |
| `cypress/tests/ui/accessibility.spec.ts`           | axe scan of `/signin`; keyboard-only sign-in and keyboard-only "add bank account" (Tab to reach, native Enter to activate) |
| `cypress/support/rwa-commands.ts`                  | Helper layer (below)                                                                                                       |
| `cypress/fixtures/graphql/schema.contract.graphql` | The contract. Regenerate with `node cypress/scripts/snapshot-graphql-schema.cjs`, only for a reviewed change               |

## Test data: how it is controlled and reset

- **Reset per test.** Every `beforeEach` calls `cy.resetDb()`, which runs `POST /testData/seed` and restores `data/database.json` from the committed seed. Every test starts from the same known state, so tests run alone or in any order.
- **Deterministic identities.** Users come from the committed seed (`cy.seedUsers()` reads them from `/testData/users`, so nothing is hard-coded). The password comes from `.env` through `cy.env`.
- **Unique data per test.** Anything a test creates gets a unique name (`uniqueName("Journey Bank")`). Assertions find _their_ row, never "the last row".
- **Seed via API, assert via UI** where the UI is not the thing under test (`cy.seedBankAccount`). Bank accounts are created through the UI only where that _is_ the thing under test: the core journey, the intercept tests, the UI→API cross-layer check and the keyboard-only flow.
- **Cleanup.** Happy-path API tests delete what they create. Tests that pin defects or seed for authorization checks rely on the per-test reset instead, so the suite must not share a backend with other runs (see Limit).
- **Multiple identities in one test.** `cy.apiSession(user)` returns that user's cookie and removes it from the browser jar. The cookie is passed explicitly, so identities never bleed into each other.
- **Limit.** The backend is a single JSON file, so two suites must not share one backend at the same time. In CI, each parallel container runs its own `yarn dev`.

## Stability rules followed

- `data-test` locators, plus `name` attributes for keyboard-focus checks and text where the text _is_ the assertion.
- There is no `cy.wait(ms)` anywhere. Waits are on aliases (`@gqlCreateBankAccount`) or retry-able assertions. The one exception to "wait on a signal" is in the D8 network tests: after a stubbed response they wait two animation frames for React to render, because the failure state has no visible signal of its own. A control test backs this up (see the spec).
- `cy.session` caches the UI login per user and validates it against `/checkAuth` (server-side), not just localStorage.
- Ran the full suite repeatedly with `--config retries=0`; latest run: 39/39 passing (24 API, 15 UI), 0 failing. The repo config keeps `retries.runMode: 2` for local runs; the CI workflow overrides it to 0.

## Helper layer, and where I stopped abstracting

`rwa-commands.ts` owns plumbing only: `byTest`, `resetDb`, `seedUsers`, `apiSession`, `gql`, `seedBankAccount`, `signIn`. I deliberately did **not** add page objects or commands like `cy.createBankAccountViaUi()`. The UI steps and every assertion stay in the spec, so a reviewer sees what is verified without opening another file. The bank form is now filled in four specs, and I've left it inline on purpose: each fills it differently (mouse, keyboard-only, stubbed responses, specific values like leading zeros), so a shared helper would need options that hide what each test does. If a fifth plain "fill and save" appeared, I'd extract `fillBankAccountForm(values)` and keep the submit and assertions in the spec.

## CI: GitHub Actions

Workflow: [`.github/workflows/take-home-suite.yml`](.github/workflows/take-home-suite.yml). It runs on pushes to `develop` and `take-home/**`, on pull requests, and on manual dispatch.

- **Job 1, `api`:** installs (cached), starts the app with `yarn start`, waits for :3000 and :3001, and runs `cypress/tests/api/**`. It takes seconds and fails fast.
- **Job 2, `ui`:** runs only if `api` passed, so browser minutes aren't spent when the API layer is already broken. It starts its own app and runs `cypress/tests/ui/**` with video on.
- **Each job gets its own backend.** The DB is one JSON file, so runs must not share it.
- **Retries are off in CI (`retries=0`).** A flaky test fails the build instead of passing quietly on attempt 2.
- **Artifacts:** screenshots on failure for both jobs; videos as well for the UI job.
- **Quality gate (a red job blocks the merge):**
  - 0 failing tests.
  - No breaking GraphQL schema change, unless the contract fixture is updated in the same PR, which makes the change visible in review.
  - 0 _new_ axe serious/critical violations.
  - Fixing a pinned defect also fails its test, on purpose, until the test is flipped. A fix can't land without its regression test.
- **Next steps for the pipeline:**
  - Make the workflow a required status check.
  - Add a JUnit reporter for test history.
  - Split UI specs across containers once the suite grows.
  - Run in Chrome once Cypress supports Chromium 158.

The repo's original `main.yml` belongs to the upstream project. It records to its Cypress Cloud account with secrets a fork doesn't have, so it is expected to fail on a fork if Actions are enabled.

## What I cut for time, and what I'd do next

- **Cut:** REST payment edge cases (negative, zero, over-balance amounts, double-submit), requests accept/reject, notifications, sign-up/onboarding, mobile viewport, Chrome/Edge runs (blocked, see the browser note).
- **Next, in order:**
  1. Double-submit a payment and confirm it is charged once.
  2. Add the bank-accounts axe scan to the suite with D14 pinned (a one-off scan already found it), and scan the new-transaction page.
  3. Contract-test the REST routes the UI uses.
