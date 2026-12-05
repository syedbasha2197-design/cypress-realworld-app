/**
 * Small helper layer for the take-home suite.
 *
 * Rule of thumb for where abstraction stops: helpers own *plumbing* (how to
 * log in, how to call GraphQL, how to reset data). Specs own *intent*: every
 * assertion and every user-visible step stays in the spec, so a reader can
 * see what is being verified without opening this file.
 */
import { BankAccount, User } from "../../src/models";

export const apiUrl = (): string => Cypress.expose("apiUrl");
/** Seed password comes from .env (SEED_DEFAULT_USER_PASSWORD) via cy.env, never hard-coded. */
const withPassword = (fn: (pw: string) => void) =>
  cy.env(["defaultPassword"]).then(({ defaultPassword }) => fn(defaultPassword));

export type GqlResponse<T = any> = Cypress.Response<{
  data?: T | null;
  errors?: Array<{ message: string; path?: string[]; locations?: unknown[] }>;
}>;

export const BANK_ACCOUNT_FIELDS = `id uuid userId bankName accountNumber routingNumber isDeleted createdAt modifiedAt`;

declare global {
  namespace Cypress {
    interface Chainable {
      /** Select by data-test attribute. */
      byTest(id: string, options?: Partial<Loggable & Timeoutable & Withinable>): Chainable<JQuery>;
      /** Reset the JSON database to the committed seed (backend /testData/seed). */
      resetDb(): Chainable<void>;
      /** First N seeded users (deterministic: the seed file is committed). */
      seedUsers(): Chainable<User[]>;
      /**
       * Log in through the REST API and return the session cookie as a header
       * value. The cookie is removed from the browser jar so that several
       * identities can be used in one test without leaking into each other.
       */
      apiSession(username: string): Chainable<string>;
      /**
       * POST /graphql. Pass `cookie` to act as a specific user, `null` for no
       * session; omit it to use whatever session the browser currently has.
       */
      gql<T = any>(
        query: string,
        variables?: Record<string, unknown>,
        opts?: { cookie?: string | null; operationName?: string }
      ): Chainable<GqlResponse<T>>;
      /** Create a bank account through GraphQL (fast seeding for UI tests). */
      seedBankAccount(
        account: Pick<BankAccount, "bankName" | "accountNumber" | "routingNumber">,
        cookie?: string
      ): Chainable<BankAccount>;
      /** UI sign-in, cached with cy.session and validated against /checkAuth. */
      signIn(username: string): Chainable<void>;
    }
  }
}

Cypress.Commands.add("byTest", (id, options) => cy.get(`[data-test="${id}"]`, options));

Cypress.Commands.add("resetDb", () => {
  cy.task("db:seed", null, { log: false });
});

Cypress.Commands.add("seedUsers", () =>
  cy
    .request(`${apiUrl()}/testData/users`)
    .its("body.results")
    .then((users: User[]) => users)
);

Cypress.Commands.add("apiSession", (username) => {
  withPassword((pw) => {
    cy.request("POST", `${apiUrl()}/login`, { type: "LOGIN", username, password: pw });
  });
  let header = "";
  cy.getCookie("connect.sid").then((c) => {
    expect(c, `session cookie for ${username}`).to.exist;
    header = `connect.sid=${c!.value}`;
  });
  cy.clearCookie("connect.sid");
  return cy.wrap(null, { log: false }).then(() => header);
});

Cypress.Commands.add("gql", (query, variables = {}, opts = {}) => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.cookie) headers.cookie = opts.cookie;
  const send = () =>
    cy.request({
      method: "POST",
      url: `${apiUrl()}/graphql`,
      headers,
      body: { query, variables, operationName: opts.operationName },
      failOnStatusCode: false,
    });
  // `cookie: null` means "explicitly anonymous": make sure the jar is empty.
  return opts.cookie === null ? cy.clearCookie("connect.sid").then(send) : send();
});

Cypress.Commands.add("seedBankAccount", (account, cookie) =>
  cy
    .gql(
      `mutation CreateBankAccount($bankName: String!, $accountNumber: String!, $routingNumber: String!) {
        createBankAccount(bankName: $bankName, accountNumber: $accountNumber, routingNumber: $routingNumber) { ${BANK_ACCOUNT_FIELDS} }
      }`,
      account,
      { cookie }
    )
    .then((res) => {
      expect(res.body.errors, "seedBankAccount errors").to.be.undefined;
      return res.body.data.createBankAccount as BankAccount;
    })
);

Cypress.Commands.add("signIn", (username) => {
  cy.session(
    ["ui", username],
    () => {
      cy.visit("/signin");
      cy.byTest("signin-username").find("input").type(username);
      withPassword((pw) => {
        cy.byTest("signin-password").find("input").type(pw, { log: false });
      });
      cy.byTest("signin-submit").click();
      cy.location("pathname").should("eq", "/");
    },
    {
      validate() {
        cy.request(`${apiUrl()}/checkAuth`).its("status").should("eq", 200);
      },
    }
  );
});

/** Unique, readable test data so parallel/retried runs never collide. */
export const uniqueName = (prefix: string) =>
  `${prefix} ${Date.now().toString(36)}${Cypress._.random(1000, 9999)}`;
