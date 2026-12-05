/**
 * GraphQL network control on the Bank Accounts screen (the only screen that
 * talks GraphQL). One intercept aliases every request by operationName; the
 * stubbing tests override just the operation they care about and let the rest
 * through to the real backend.
 *
 * For each failure mode the comment states what the UI SHOULD do; the
 * assertions pin what it DOES, and the gap is listed in DEFECTS.md.
 */
import { User } from "../../../src/models";
import { apiUrl, uniqueName } from "../../support/rwa-commands";

const gqlUrl = () => `${apiUrl()}/graphql`;

/** Alias every GraphQL call as @gql<OperationName>. */
const aliasGraphQL = () =>
  cy.intercept("POST", gqlUrl(), (req) => {
    req.alias = `gql${req.body.operationName}`;
  });

/** Stub one operation; everything else reaches the real API. */
const stubOperation = (operationName: string, reply: (req: any) => void) =>
  cy.intercept("POST", gqlUrl(), (req) => {
    if (req.body.operationName === operationName) {
      req.alias = `stub${operationName}`;
      reply(req);
    }
  });

/**
 * The empty state ("No Bank Accounts") is the machine's *initial* render, so it
 * is already on screen before any response arrives. After cy.wait() on the
 * response, flush two animation frames so React has rendered whatever the app
 * does with that response before we assert what is (not) shown. Without this,
 * the negative checks below would pass even if a fix added an error message.
 */
const afterResponseRendered = () =>
  cy
    .window({ log: false })
    .then(
      (win) =>
        new Cypress.Promise((resolve) =>
          win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve(null)))
        )
    );

describe("Bank accounts: GraphQL network control", () => {
  let user: User;

  beforeEach(() => {
    cy.resetDb();
    cy.seedUsers().then((users) => (user = users[0]));
    cy.then(() => cy.signIn(user.username));
  });

  it("sends the expected operations and variables when creating an account", () => {
    const bankName = uniqueName("Intercept Bank");
    aliasGraphQL();

    cy.visit("/bankaccounts");
    cy.wait("@gqlListBankAccount")
      .its("request.body.query")
      .should("contain", "query ListBankAccount");

    cy.byTest("bankaccount-new").click();
    cy.byTest("bankaccount-bankName-input").find("input").type(bankName);
    cy.byTest("bankaccount-routingNumber-input").find("input").type("987654321");
    cy.byTest("bankaccount-accountNumber-input").find("input").type("123456789");
    cy.byTest("bankaccount-submit").click();

    cy.wait("@gqlCreateBankAccount").then(({ request, response }) => {
      expect(request.body.query).to.contain("mutation CreateBankAccount");
      expect(request.body.variables).to.include({
        bankName,
        routingNumber: "987654321",
        accountNumber: "123456789",
      });
      // The UI also sends `userId`, which the mutation does not declare. The
      // server ignores it and uses the session (good), but it is dead payload
      // that would become an IDOR if a resolver ever started trusting it.
      expect(request.body.variables).to.have.property("userId", user.id);
      expect(response!.body.data.createBankAccount.userId).to.eq(user.id);
    });

    // The list is re-fetched after the mutation, and shows the new account.
    cy.wait("@gqlListBankAccount");
    cy.byTest("bankaccount-list").should("contain.text", bankName);
  });

  // Control for the D8 tests: with the real response the seeded account renders.
  // This proves the empty state in the stubbed tests is caused by the failure,
  // not by the page still loading.
  it("shows the seeded account when the list request succeeds (control)", () => {
    aliasGraphQL();
    cy.visit("/bankaccounts");
    cy.wait("@gqlListBankAccount");
    cy.task<any>("find:database", {
      entity: "bankaccounts",
      query: { userId: user.id, isDeleted: false },
    }).then((seeded) => {
      cy.byTest(`bankaccount-list-item-${seeded.id}`).should("contain.text", seeded.bankName);
    });
    cy.byTest("empty-list-header").should("not.exist");
  });

  // SHOULD: show an error ("We couldn't load your bank accounts") with a retry,
  // and must not claim the user has no accounts.
  // DOES: treats `data: null` as an empty list and shows "No Bank Accounts" (D8),
  // which invites the user to add a duplicate account.
  it("GraphQL error on list (200 + errors[]) is shown as an empty list (D8)", () => {
    stubOperation("ListBankAccount", (req) =>
      req.reply({
        statusCode: 200,
        body: {
          errors: [{ message: "Internal server error", path: ["listBankAccount"] }],
          data: { listBankAccount: null },
        },
      })
    );

    cy.visit("/bankaccounts");
    cy.wait("@stubListBankAccount");
    afterResponseRendered();
    cy.byTest("empty-list-header").should("have.text", "No Bank Accounts");
    cy.byTest("bankaccount-list").should("not.exist");
    cy.get("[data-test^=alert-bar]").should("not.exist");
  });

  // SHOULD: keep the user on the form (or show an error) and not pretend success.
  // DOES: navigates back to the list as if it worked; the account is silently
  // missing and no error is shown (D9).
  it("GraphQL error on create is swallowed: no account, no message (D9)", () => {
    const bankName = uniqueName("Never Saved");
    stubOperation("CreateBankAccount", (req) =>
      req.reply({
        statusCode: 200,
        body: {
          errors: [{ message: "Bank name rejected", path: ["createBankAccount"] }],
          data: { createBankAccount: null },
        },
      })
    );
    aliasGraphQL();

    cy.visit("/bankaccounts/new");
    cy.byTest("bankaccount-bankName-input").find("input").type(bankName);
    cy.byTest("bankaccount-routingNumber-input").find("input").type("987654321");
    cy.byTest("bankaccount-accountNumber-input").find("input").type("123456789");
    cy.byTest("bankaccount-submit").click();

    cy.wait("@stubCreateBankAccount");
    cy.wait("@gqlListBankAccount");
    afterResponseRendered();
    cy.location("pathname").should("eq", "/bankaccounts");
    cy.byTest("bankaccount-list").should("be.visible").and("not.contain.text", bankName);
    cy.get("[data-test^=alert-bar]").should("not.exist");
  });

  // SHOULD: an offline/retry message. DOES: same misleading empty state (D8).
  it("network failure on list is shown as an empty list (D8)", () => {
    stubOperation("ListBankAccount", (req) => req.reply({ forceNetworkError: true }));

    cy.visit("/bankaccounts");
    cy.wait("@stubListBankAccount").its("error").should("exist");
    afterResponseRendered();
    cy.byTest("empty-list-header").should("have.text", "No Bank Accounts");
    cy.get("[data-test^=alert-bar]").should("not.exist");
  });
});
