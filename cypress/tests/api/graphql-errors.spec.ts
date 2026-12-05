/**
 * Error and edge conditions. Each case states the EXPECTED behaviour (what a
 * reasonable API consumer would want) and asserts the ACTUAL behaviour, so the
 * gap is visible in the test itself. Where they differ the defect id refers to
 * DEFECTS.md.
 *
 * Note on status codes: graphql-http follows the GraphQL-over-HTTP spec. With
 * `Accept: application/json` it returns 200 even for validation errors, so we
 * assert on the `errors` array, not just on the HTTP status.
 */
import { uniqueName } from "../../support/rwa-commands";

const LIST = `query ListBankAccount { listBankAccount { id userId } }`;
const CREATE = `mutation CreateBankAccount($bankName: String!, $accountNumber: String!, $routingNumber: String!) {
  createBankAccount(bankName: $bankName, accountNumber: $accountNumber, routingNumber: $routingNumber) { id bankName accountNumber routingNumber }
}`;

describe("GraphQL error handling", () => {
  beforeEach(() => cy.resetDb());

  context("no session", () => {
    // EXPECTED: a clear authentication error (e.g. extensions.code
    // UNAUTHENTICATED or HTTP 401), no data, no internals in the message.
    // ACTUAL: HTTP 200 and a raw JavaScript TypeError leaked to the client (D2).
    it("listBankAccount without a session returns an error and no data", () => {
      cy.gql(LIST, {}, { cookie: null }).then((res) => {
        expect(res.status).to.eq(200);
        expect(res.body.data!.listBankAccount, "no data leaked").to.be.null;
        expect(res.body.errors).to.have.length(1);
        expect(res.body.errors![0].path).to.deep.eq(["listBankAccount"]);
        // Pinning the leak so it is noticed when fixed (then flip this assertion).
        expect(res.body.errors![0].message, "D2: internal error leaks").to.contain(
          "Cannot read properties of undefined"
        );
      });
    });

    it("createBankAccount without a session writes nothing", () => {
      const bankName = uniqueName("Anon");
      cy.gql(
        CREATE,
        { bankName, accountNumber: "123456789", routingNumber: "987654321" },
        { cookie: null }
      ).then((res) => {
        expect(res.body.data!.createBankAccount).to.be.null;
        expect(res.body.errors).to.have.length(1);
      });
      // Prove nothing was persisted: read the raw table via the test-data API.
      cy.task("filter:database", { entity: "bankaccounts", query: { bankName } }).should(
        "be.empty"
      );
    });
  });

  context("invalid requests (rejected by validation before any resolver runs)", () => {
    let cookie: string;
    beforeEach(() => {
      cy.seedUsers().then((users) => cy.apiSession(users[0].username).then((c) => (cookie = c)));
    });

    // EXPECTED + ACTUAL: validation error naming the field, no `data` key at all
    // (spec: a request that fails validation is never executed).
    it("unknown field is rejected with a descriptive error", () => {
      cy.gql(`{ listBankAccount { id doesNotExist } }`, {}, { cookie }).then((res) => {
        expect(res.body).not.to.have.property("data");
        expect(res.body.errors![0].message).to.eq(
          'Cannot query field "doesNotExist" on type "BankAccount".'
        );
      });
    });

    // EXPECTED + ACTUAL: one error per missing required (String!) argument.
    it("missing required arguments are each reported", () => {
      cy.gql(`mutation { createBankAccount(bankName: "Only name") { id } }`, {}, { cookie }).then(
        (res) => {
          expect(res.body).not.to.have.property("data");
          const messages = res.body.errors!.map((e) => e.message);
          expect(messages).to.have.length(2);
          expect(messages.join()).to.contain('"accountNumber" of type "String!" is required');
          expect(messages.join()).to.contain('"routingNumber" of type "String!" is required');
        }
      );
    });

    it("wrong variable type is rejected", () => {
      cy.gql(
        `mutation D($id: ID!) { deleteBankAccount(id: $id) }`,
        { id: { not: "an id" } },
        { cookie }
      ).then((res) => {
        expect(res.body.errors![0].message).to.match(/Variable "\$id" got invalid value/);
      });
    });
  });

  context("invalid values (pass the type system, should fail business rules)", () => {
    // EXPECTED: the same rules the UI enforces (bank name >= 5 chars, routing
    // number exactly 9 digits, account number 9-12 digits) are enforced by the
    // API. ACTUAL: anything that is a String is accepted and stored (D3), so the
    // UI validation is trivially bypassed.
    it("accepts an empty bank name and non-numeric account/routing numbers (D3)", () => {
      cy.seedUsers()
        .then((users) => cy.apiSession(users[0].username))
        .then((cookie) => {
          const bad = { bankName: "", accountNumber: "not-a-number", routingNumber: "1" };
          cy.gql(CREATE, bad, { cookie }).then((res) => {
            expect(res.body.errors, "no validation error returned").to.be.undefined;
            expect(res.body.data!.createBankAccount).to.include(bad);
          });
        });
    });

    // EXPECTED: deleting an id that does not exist returns false or an error.
    // ACTUAL: returns true (D5) - the client cannot tell a no-op from success.
    it("deleting a non-existent id reports success (D5)", () => {
      cy.seedUsers()
        .then((users) => cy.apiSession(users[0].username))
        .then((cookie) => {
          cy.gql(`mutation { deleteBankAccount(id: "does-not-exist") }`, {}, { cookie })
            .its("body.data.deleteBankAccount")
            .should("eq", true);
        });
    });
  });
});
