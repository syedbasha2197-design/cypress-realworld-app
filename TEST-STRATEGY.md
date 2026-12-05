# Test strategy: Cypress RWA (GraphQL + UI)

_One page, written before the test code. Defect ids (D1…) refer to [DEFECTS.md](DEFECTS.md)._

## 1. Questions (and what I assume when nobody answers)

| Ask      | Question                                                                                    | Working assumption                                                                      |
| -------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Product  | Should deleted bank accounts still be listed? Can a user delete their _only_ account?       | Soft delete is intended; deleted accounts are shown labelled "(Deleted)".               |
| Product  | What should a user see if their accounts fail to load?                                      | An error with a retry option, never "No Bank Accounts".                                 |
| Product  | Is a payment final when the confirmation screen appears, or only after the API confirms it? | The API response is the source of truth.                                                |
| Dev      | Is GraphQL meant to replace the REST `/bankAccounts` routes? Which one is canonical?        | Both are live, so both are attack surface. GraphQL is in scope, REST only for evidence. |
| Dev      | Are dates in GraphQL supposed to be ISO-8601?                                               | Yes (D6 says otherwise).                                                                |
| Dev      | Is `/testData` ever deployed outside dev/test?                                              | No, but nothing in code prevents it except `NODE_ENV`.                                  |
| Security | Who may call `/graphql` without a session, and is introspection allowed in prod?            | Nothing without a session; introspection off in prod.                                   |
| Security | What is the authorization rule for bank accounts?                                           | Owner only, for read and write.                                                         |

## 2. Priorities and layering (what I automate first)

| #   | Risk                                                                             | Why first                                                                          | Layer                                                          |
| --- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 1   | **One user reads or changes another user's bank account**                        | Money and PII. Highest impact, and cheap to test.                                  | GraphQL (two real sessions)                                    |
| 2   | **Core journey breaks: sign in → add bank → pay → see it**                       | It is the product. A regression here is a P1.                                      | UI end to end, plus a balance check in the backend             |
| 3   | **Contract drift between UI and API** (renamed field, nullability)               | The UI uses hand-written queries, and a breaking change fails silently at runtime. | GraphQL schema diff against a committed contract               |
| 4   | **API accepts bad input / unauthenticated calls**                                | The UI validates, the API must too.                                                | GraphQL error tests                                            |
| 5   | **UI misreports failures** (GraphQL `errors[]`, network down)                    | In a payments app, "nothing there" is worse than "error".                          | UI with `cy.intercept` stubs                                   |
| 6   | **UI ↔ API agreement** (what you create is what is stored, delete is reflected) | Catches serialisation bugs such as leading zeros and soft delete.                  | Cross-layer: UI write + GraphQL read, GraphQL seed + UI delete |

**Not through the browser:** authorization, validation rules, schema shape, error codes and seeding. These are faster, more precise and less flaky at the API layer. The browser is only for what a user sees and does.

**Data control:** every test re-seeds the DB (`/testData/seed`), creates uniquely named data and owns its identities. No test depends on another or on run order.

## 3. Out of scope (deliberately, given 2–2.5 h)

- **Transactions, likes, comments, notifications, contacts, user settings.** These are REST, not GraphQL. I'd explore them manually first, especially payment requests, accept/reject, and negative or huge amounts.
- **Sign-up and onboarding.** Lower risk than payments, and slow through the UI.
- **Auth providers (Auth0/Okta/Cognito/Google).** These need external tenants.
- **Mobile viewport, visual regression, cross-browser.** Chrome/Edge 158 also crash Cypress 16.1.1 on this machine (see TESTING.md).
- **Load and concurrency, e.g. double-submit of a payment.** High value, but needs more than Cypress. I'd explore this manually and with k6.
- **Full WCAG audit and screen readers.** These are manual. Automation here is one axe scan and one keyboard path.

## 4. Risks that worry me most

1. **Authorization is per-resolver and easy to forget.** `deleteBankAccount` has no owner check (D1, confirmed). REST `GET /bankAccounts/:id` exposes another user's full account and routing numbers (D4).
2. **Session/auth handling.** `/graphql` is not behind the auth guard. Unauthenticated calls hit resolvers and leak raw `TypeError`s (D2). The session secret is the hard-coded `"session secret"` (cookie forgery if it ever ships). `/login` returns the bcrypt hash (D11).
3. **Error handling in the UI hides failures** (D8, D9). That invites duplicate actions, which is dangerous with money.
4. **Server-side validation is missing** (D3). The UI is the only gate.
5. **Shared, file-based test data.** `data/database.json` is one global file, so parallel CI runs on one backend would collide. Hence re-seeding per test and one backend per CI container.
6. **Money as integers ×100, with display that uses `parseInt`.** Fractional amounts may display wrongly. Not yet automated, flagged for exploration. _(Later confirmed and worse: cents are dropped when stored and charged, see D12.)_
