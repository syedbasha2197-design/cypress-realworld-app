/**
 * Data isolation between users. Two real sessions (Alice / Bob) are created in
 * the same test; their cookies are passed explicitly so neither identity can
 * leak into the other through the browser cookie jar.
 */
import { BankAccount, User } from "../../../src/models";
import { uniqueName } from "../../support/rwa-commands";

const LIST = `query ListBankAccount { listBankAccount { id userId isDeleted } }`;

describe("GraphQL authorization between users", () => {
  let alice: User;
  let bob: User;
  let aliceCookie: string;
  let bobCookie: string;
  let alicesAccount: BankAccount;

  beforeEach(() => {
    cy.resetDb();
    cy.seedUsers().then((users) => {
      [alice, bob] = users;
      cy.apiSession(alice.username).then((c) => (aliceCookie = c));
      cy.apiSession(bob.username).then((c) => (bobCookie = c));
    });
    cy.then(() =>
      cy
        .seedBankAccount(
          {
            bankName: uniqueName("Alice Private"),
            accountNumber: "123456789",
            routingNumber: "987654321",
          },
          aliceCookie
        )
        .then((a) => (alicesAccount = a))
    );
  });

  it("a user cannot read another user's bank accounts", () => {
    cy.gql<{ listBankAccount: BankAccount[] }>(LIST, {}, { cookie: bobCookie }).then((res) => {
      const list = res.body.data!.listBankAccount;
      // Bob has a seeded account: an empty list would make the checks below vacuous.
      expect(list, "Bob sees his own accounts").to.be.an("array").and.not.be.empty;
      expect(list.map((a) => a.id)).not.to.include(alicesAccount.id);
      list.forEach((a) => expect(a.userId).to.eq(bob.id));
    });
  });

  // EXPECTED: Bob gets an authorization error and Alice's account is untouched.
  // ACTUAL: Bob gets `true` and Alice's account is soft-deleted (D1, IDOR).
  //
  // Known defects are pinned as *current* behaviour so the suite stays green and
  // any red is a new regression. When D1 is fixed this test fails, and the fix
  // PR flips it to the expected assertions in the comment above.
  it("DEFECT D1: a user CAN delete another user's bank account (IDOR)", () => {
    cy.gql(
      `mutation D($id: ID!) { deleteBankAccount(id: $id) }`,
      { id: alicesAccount.id },
      { cookie: bobCookie }
    )
      .its("body")
      .should("deep.eq", { data: { deleteBankAccount: true } });

    cy.gql<{ listBankAccount: BankAccount[] }>(LIST, {}, { cookie: aliceCookie })
      .its("body.data.listBankAccount")
      .then((list: BankAccount[]) => {
        const mine = list.find((a) => a.id === alicesAccount.id);
        expect(mine, "Alice's account row").to.exist;
        expect(mine!.isDeleted, "Bob deleted Alice's account").to.eq(true);
      });
  });

  // Worse than D1: no session at all is needed. Unlike list/create, the delete
  // resolver never reads ctx.user, so it does not even crash (D2) - it just runs.
  // EXPECTED: an authentication error and Alice's account untouched.
  // ACTUAL (D1): `true`, and Alice's account is soft-deleted by an anonymous caller.
  it("DEFECT D1: an anonymous caller CAN delete any user's bank account", () => {
    cy.gql(
      `mutation D($id: ID!) { deleteBankAccount(id: $id) }`,
      { id: alicesAccount.id },
      { cookie: null }
    )
      .its("body")
      .should("deep.eq", { data: { deleteBankAccount: true } });

    cy.gql<{ listBankAccount: BankAccount[] }>(LIST, {}, { cookie: aliceCookie })
      .its("body.data.listBankAccount")
      .then((list: BankAccount[]) => {
        const mine = list.find((a) => a.id === alicesAccount.id);
        expect(mine, "Alice's account row").to.exist;
        expect(mine!.isDeleted, "an anonymous request deleted Alice's account").to.eq(true);
      });
  });
});
