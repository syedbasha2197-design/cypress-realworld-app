# AI log

## Tool and how I used it

**Tool:** Claude Code (Anthropic's coding agent, running Claude Opus 5.5) inside this repo. It could read the code, run terminal commands and Cypress, and write files. Partway through, it also launched a **second, independent Claude agent** to review the suite. That reviewer had no access to the first agent's reasoning, only to the code.

**How I worked with it:** I set the direction and made the decisions; it did most of the typing. I worked in two phases:

1. **Build.** I gave it the full brief and let it explore the code and probe the live API before it wrote any test. Then it iterated on real Cypress runs with retries switched off, so flakiness could not hide.
2. **Harden.** I drove a list of follow-up tasks one at a time: verify a suspected bug, turn manual findings into tests, get an independent review, fix what it found, add CI, re-run everything. Most of the real defects and most of the AI's mistakes surfaced in this phase.

Everything in the "what went wrong" table was caught by **running something** (a test, a probe, a review), not by trusting the first draft.

## Prompts I used (in order)

_The prompts I used to build and test the suite. The setup prompts are paraphrased for clarity with the meaning unchanged; the hardening prompts are as sent, with typos fixed. Messages that only confirmed context, dealt with git housekeeping, or edited this log are left out._

**Setup and the build**

1. **Continue from my setup notes.** I attached my own status report (`Cypress_Real_World_App_Progress_Summary.pdf`) covering the port conflicts (Vite on 3002, API on 3003), what I'd already fixed, and the open next steps, and asked it to pick up from there.
   _It re-checked ports 3000–3003, confirmed `.env` and `cypress.config.ts` already agreed on 3000/3001 so no config change was needed, and started the app on the correct ports._
2. **Build the suite from the brief, then push it to my fork.** I pasted the full assignment text and asked it to deliver everything the brief asks for: strategy, GraphQL tests, UI tests, defects list and AI log, committed and pushed when done.
   _It read the GraphQL schema and resolvers, probed the live API with two real users before writing any test (this found D1 first), then built and ran the suite._
3. **Prove it with a fresh run.** I asked to see the actual test results rather than a summary.
   _A full run with retries off, results shown per spec._
4. **Record the run.** I asked for video of the suite running.
   _A full run with Cypress video recording on, one video per spec, to share with reviewers._

**Hardening: one task per prompt**

5. _"Verify the parseInt concern with a $10.50 payment."_
6. _"Add it to DEFECTS.md as D12 and pin it in a test."_
7. _"Turn D4 into an API test."_
8. _"Turn D11 into an API test."_
9. _"Review the whole suite as a skeptical senior QA."_
10. _"Fix the top issues from that review."_
11. _"Run each spec on its own and confirm all pass."_
12. _"Run an axe scan on the bank accounts page."_
13. _"Add a keyboard-only check for creating a bank account."_
14. _"Add a GitHub Actions workflow for the suite."_
15. _"Explain the quality gate in 5 interview bullet points."_
16. _"Run the full suite again with retries off."_
17. _"Update TESTING.md and DEFECTS.md with anything that changed."_

**Decisions I made when it asked**

- **Push target:** update `develop` as well as a feature branch, so reviewers see the work as soon as they open the repo.
- **Review fixes:** I accepted its recommended subset. Security gaps, tests that could pass while the app is broken, and wrong docs were fixed. New-coverage ideas (UI queries against the schema, axe on more pages) went to "next steps".

## What the AI got wrong or weak, and what changed

### Build phase

| #   | What it produced                                                                       | What was wrong                                                                                                         | How it was caught                          | What changed                                                                                          |
| --- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| W1  | Login helper read the password with `Cypress.env()`                                    | Cypress 16 moved secrets to the async `cy.env()`. The helper would have silently fallen back to a hard-coded password. | Compared with the repo's own `commands.ts` | Switched to `cy.env`, no fallback                                                                     |
| W2  | `apiSession` queued a Cypress command and returned a plain value from the same `.then` | Classic Cypress mistake ("mixing up async and sync code"). 5 tests failed in `beforeEach`.                             | First API run                              | Value captured in a closure, returned via `cy.wrap().then`                                            |
| W3  | Assumed `createdAt` is always ISO-8601                                                 | Newly created rows come back as epoch ms (`"1796480512845"`)                                                           | API test failed                            | The assumption matched what a client should expect, so the API is wrong. Logged as **D6** and pinned. |
| W4  | Keyboard test pressed Tab before checking focus                                        | Raced React's `autoFocus`. Its first theory ("`cy.press` doesn't work in Electron") was **wrong**.                     | Throwaway probe spec showed Tab works      | Wait for the auto-focused field first                                                                 |
| W5  | Pinned the axe violation by a selector it guessed                                      | axe reports its own selector (`a[target="_blank"]`)                                                                    | Test failure diff                          | Resolve axe's selector to the element, pin by `href`                                                  |
| W6  | Called `cy.task` inside axe's native promise                                           | Worked, but the same async/sync smell as W2                                                                            | Self-review                                | Logging moved into the Cypress chain                                                                  |
| W7  | Wrote the D1 test to fail on purpose                                                   | Inconsistent with the other defect tests. A permanently red suite teaches people to ignore red.                        | Review of the pass/fail approach           | All known defects pinned as current behaviour, expected behaviour in a comment                        |
| W8  | Assumed Chrome would be the run browser                                                | Chrome **and** Edge 158 crash Cypress 16.1.1 before any test runs                                                      | Actual run                                 | Electron, documented. A tool issue, not an app defect.                                                |

### Hardening phase

| #   | What it produced                                                                                              | What was wrong                                                                                                                                                                                                     | How it was caught                                                 | What changed                                                                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| W9  | From reading code: "$10.50 will probably _display_ as $10.00"                                                 | **Underestimated.** The backend validator's `.toInt()` truncates the amount before it is stored, so the user is _charged_ $10.00.                                                                                  | Prompt 5: a real payment, with stored amount and balances checked | **D12** (Critical, money). The code-reading guess would have shipped as a cosmetic issue.                                                                                |
| W10 | One D12 test covering "what's stored" and "what's shown"                                                      | It mixed two separate bugs: backend `toInt` and frontend `parseInt` on the typed amount. Fixing one wouldn't have flipped the test cleanly.                                                                        | Independent review (prompt 9)                                     | Split into **D12** (API test) and **D13** (UI test). Each fix flips exactly one assertion.                                                                               |
| W11 | D1 tested only "signed-in user deletes another user's account"                                                | **Missed the worse case:** the delete resolver never checks the session, so _anonymous_ callers can delete any account. The docs said unauthenticated calls "crash", which is true for list/create but not delete. | Independent review                                                | New test, D1 and D2 rewritten                                                                                                                                            |
| W12 | D4 tested only the REST _read_                                                                                | The REST _delete_ has the same missing owner check, which is worse than reading                                                                                                                                    | Independent review, confirmed in `bankaccount-routes.ts`          | New D4 delete test                                                                                                                                                       |
| W13 | D8 tests: "empty state shown, no error alert"                                                                 | **Could pass while the feature is broken.** The empty state is the page's _initial_ render, so the checks passed before the response was even handled.                                                             | Independent review                                                | Real-response **control test**, plus a two-frame render flush before the negative checks. The flush is a partial measure; the control test is what makes it trustworthy. |
| W14 | Isolation test: "Bob's list doesn't contain Alice's account"                                                  | Would also pass if everyone's list were empty                                                                                                                                                                      | Independent review                                                | Asserts Bob's list is non-empty first                                                                                                                                    |
| W15 | Docs: "26/26", "API tests clean up", "only the core journey creates via UI", "extract a helper at a 4th spec" | All four went stale as the suite grew                                                                                                                                                                              | Review + prompt 17                                                | Rewritten to match the code                                                                                                                                              |
| W16 | **The reviewer's** suggestion: use native `cy.press(ENTER)` for keyboard tests                                | **The reviewing AI was wrong too.** In Cypress 16.1.1/Electron, native Enter via `cy.press` activates nothing, and the simulated `.type("{enter}")` can't follow a link.                                           | Prompt 13: experiments with Enter, Space and simulated Enter      | Small helper that sends a real Enter (with the `\r` a keyboard produces) through the DevTools protocol. Both keyboard flows now use real key presses.                    |
| W17 | Test comment: "the seed users all share one [hash]"                                                           | Wrong: bcrypt salts every hash. They share a _password_.                                                                                                                                                           | Self-review while writing D11                                     | Comment corrected                                                                                                                                                        |
| W18 | GitHub Actions workflow                                                                                       | It **could not run it on GitHub** from my machine                                                                                                                                                                  | Known limitation                                                  | Validated the YAML, and ran each job's exact command locally (API 24/24, UI 15/15). First real run happens on push.                                                      |

## Where I wouldn't trust the AI on its own

- **Code reading as evidence.** W9 is the clearest example: the guess from reading code was "display bug", and the truth was "money bug". Anything not reproduced is listed as an _unverified concern_ in DEFECTS.md, never as a defect.
- **Its own test coverage.** The first build missed the worst variant of its own top finding (W11, W12) and had tests that could pass vacuously (W13, W14). An independent review caught them, and that review was another AI, which was itself wrong once (W16). Neither replaces running things.
- **Security severity.** Each authorization defect is only rated after being reproduced with real sessions, and the response bodies are recorded as evidence.
- **Its explanations of failures.** Three times its first explanation was wrong (W4, W8, W16). I treat a diagnosis as a hypothesis until a run confirms it.

## What I took away

The AI was fastest at plumbing: helpers, intercepts, schema diffing, the CI file. It was weakest where it _assumed_ how the app behaves. The most valuable prompts were the ones that forced verification ("verify with a real $10.50 payment", "review as a skeptical senior QA"). Between them they produced the two most serious findings (D12 and the anonymous delete in D1) and exposed tests that could not fail.
