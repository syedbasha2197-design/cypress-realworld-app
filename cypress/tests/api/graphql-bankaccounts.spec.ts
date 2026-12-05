/**
 * Happy path: the bank-account query and mutations a user depends on to fund
 * payments. Each test creates its own uniquely named data and deletes it, and
 * the DB is re-seeded first, so tests are safe to run repeatedly and in any order.
 */
import { BankAccount, User } from "../../../src/models";
import { BANK_ACCOUNT_FIELDS, uniqueName } from "../../support/rwa-commands";

const LIST = `query ListBankAccount { listBankAccount { ${BANK_ACCOUNT_FIELDS} } }`;
const DELETE = `mutation DeleteBankAccount($id: ID!) { deleteBankAccount(id: $id) }`;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const EPOCH_MS = /^\d{13}$/;

/** Shape check against the contract: types, required fields and nullability. */
const expectBankAccountShape = (a: BankAccount) => {
  expect(a.id, "id (ID!)").to.be.a("string").and.not.be.empty;
  expect(a.uuid, "uuid").to.match(/^[0-9a-f-]{36}$/);
  expect(a.userId, "userId").to.be.a("string").and.not.be.empty;
  expect(a.bankName, "bankName").to.be.a("string");
  expect(a.accountNumber, "accountNumber").to.be.a("string");
  expect(a.routingNumber, "routingNumber").to.be.a("string");
  expect(a.isDeleted, "isDeleted").to.be.a("boolean");
  // createdAt is typed String; it must at least be a parseable timestamp.
  // Its *format* is inconsistent (D6), asserted separately below.
  const raw = String(a.createdAt);
  expect(a.createdAt, "createdAt").to.be.a("string");
  const parsed = EPOCH_MS.test(raw) ? new Date(Number(raw)) : new Date(raw);
  expect(parsed.getTime(), "createdAt is a parseable timestamp").not.to.be.NaN;
};

describe("GraphQL bank accounts: happy path", () => {
  let user: User;
  let cookie: string;

  beforeEach(() => {
    cy.resetDb();
    cy.seedUsers().then((users) => {
      user = users[0];
      cy.apiSession(user.username).then((c) => (cookie = c));
    });
  });

  it("listBankAccount returns only the caller's accounts, each with a valid shape", () => {
    cy.gql<{ listBankAccount: BankAccount[] }>(LIST, {}, { cookie }).then((res) => {
      expect(res.status).to.eq(200);
      expect(res.body.errors).to.be.undefined;
      const list = res.body.data!.listBankAccount;
      expect(list, "[BankAccount!] is a list").to.be.an("array").and.not.be.empty;
      list.forEach((a) => {
        expectBankAccountShape(a);
        expect(a.createdAt, "seeded rows serialise as ISO-8601").to.match(ISO_DATE);
        expect(a.userId, "data isolation").to.eq(user.id);
      });
    });
  });

  it("createBankAccount returns the new account bound to the session user, then cleans up", () => {
    const input = {
      bankName: uniqueName("API Bank"),
      accountNumber: "123456789",
      routingNumber: "987654321",
    };

    cy.seedBankAccount(input, cookie).then((created) => {
      expectBankAccountShape(created);
      expect(created).to.include({ ...input, userId: user.id, isDeleted: false });
      // DEFECT D6: the same String field comes back as epoch milliseconds for
      // rows created in this server process, but ISO-8601 for rows loaded from
      // disk. Clients that parse it as an ISO string get "Invalid Date".
      expect(created.createdAt, "D6: epoch-ms instead of ISO").to.match(EPOCH_MS);

      // The mutation result must agree with what a subsequent read returns.
      cy.gql<{ listBankAccount: BankAccount[] }>(LIST, {}, { cookie })
        .its("body.data.listBankAccount")
        .should((list: BankAccount[]) => {
          expect(list.find((a) => a.id === created.id)).to.deep.include(input);
        });

      // Cleanup (also covered by resetDb, but the test should not rely on it).
      cy.gql(DELETE, { id: created.id }, { cookie })
        .its("body.data.deleteBankAccount")
        .should("eq", true);
    });
  });

  it("deleteBankAccount is a soft delete: the account stays in the list flagged isDeleted", () => {
    cy.seedBankAccount(
      { bankName: uniqueName("Delete Me"), accountNumber: "123456789", routingNumber: "987654321" },
      cookie
    ).then((created) => {
      cy.gql(DELETE, { id: created.id }, { cookie }).then((res) => {
        expect(res.body.errors).to.be.undefined;
        expect(res.body.data!.deleteBankAccount).to.eq(true);
      });

      cy.gql<{ listBankAccount: BankAccount[] }>(LIST, {}, { cookie })
        .its("body.data.listBankAccount")
        .then((list: BankAccount[]) => {
          const after = list.find((a) => a.id === created.id);
          // Observed: still listed, isDeleted=true, modifiedAt NOT updated.
          // Clients must filter on isDeleted themselves (the UI shows "(Deleted)").
          expect(after, "deleted account is still returned").to.exist;
          expect(after!.isDeleted).to.eq(true);
          expect(after!.modifiedAt, "modifiedAt not bumped on delete (DEFECT D7)").to.eq(
            created.modifiedAt
          );
        });
    });
  });
});
