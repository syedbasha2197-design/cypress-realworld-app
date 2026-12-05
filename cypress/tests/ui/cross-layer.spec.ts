/**
 * Cross-layer checks: what one layer writes, the other layer must see.
 * Seeding through GraphQL keeps the UI part fast and focused.
 */
import { BankAccount, User } from "../../../src/models";
import { BANK_ACCOUNT_FIELDS, uniqueName } from "../../support/rwa-commands";

const LIST = `query ListBankAccount { listBankAccount { ${BANK_ACCOUNT_FIELDS} } }`;

describe("Bank accounts across API and UI", () => {
  let user: User;

  beforeEach(() => {
    cy.resetDb();
    cy.seedUsers().then((users) => (user = users[0]));
    cy.then(() => cy.signIn(user.username));
  });

  it("an account created through the UI is stored exactly as entered (verified via GraphQL)", () => {
    const bankName = uniqueName("UI Made");
    cy.visit("/bankaccounts/new");
    cy.byTest("bankaccount-bankName-input").find("input").type(bankName);
    cy.byTest("bankaccount-routingNumber-input").find("input").type("011000015");
    cy.byTest("bankaccount-accountNumber-input").find("input").type("000123456789");
    cy.byTest("bankaccount-submit").click();
    cy.byTest("bankaccount-list").should("contain.text", bankName);

    // Same browser session -> cy.gql uses the UI's cookie.
    cy.gql<{ listBankAccount: BankAccount[] }>(LIST)
      .its("body.data.listBankAccount")
      .then((list: BankAccount[]) => {
        const stored = list.find((a) => a.bankName === bankName);
        expect(stored, "account persisted").to.exist;
        expect(stored).to.include({
          userId: user.id,
          // Leading zeros matter for bank numbers: they must survive as strings.
          routingNumber: "011000015",
          accountNumber: "000123456789",
          isDeleted: false,
        });
      });
  });

  it("an account seeded via GraphQL shows in the UI, and a UI delete is reflected in the API", () => {
    cy.seedBankAccount({
      bankName: uniqueName("API Made"),
      accountNumber: "123456789",
      routingNumber: "987654321",
    }).then((seeded) => {
      cy.visit("/bankaccounts");
      cy.byTest(`bankaccount-list-item-${seeded.id}`)
        .should("contain.text", seeded.bankName)
        .find("[data-test=bankaccount-delete]")
        .click();

      // UI: soft-deleted accounts stay listed, labelled, with no delete button.
      cy.byTest(`bankaccount-list-item-${seeded.id}`)
        .should("contain.text", `${seeded.bankName} (Deleted)`)
        .find("[data-test=bankaccount-delete]")
        .should("not.exist");

      // API agrees.
      cy.gql<{ listBankAccount: BankAccount[] }>(LIST)
        .its("body.data.listBankAccount")
        .should((list: BankAccount[]) => {
          expect(list.find((a) => a.id === seeded.id)).to.include({ isDeleted: true });
        });
    });
  });
});
