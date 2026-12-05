/**
 * Core journey, end to end through the UI:
 *   sign in -> add a bank account -> pay another user -> verify the result
 *
 * The UI is the thing under test, so every step is driven through it. Results
 * are verified where the app shows server data (the "Mine" feed) and in the
 * backend (balances moved by exactly the amount), because a payments UI can look
 * right while the money is wrong. The confirmation screen is checked too, but it
 * only echoes what the user typed (TransactionCreateStepThree.tsx builds it from
 * client state), so it is not evidence of what the server stored.
 */
import { User } from "../../../src/models";
import { apiUrl, uniqueName } from "../../support/rwa-commands";

const balanceOf = (id: string) =>
  cy.task<User>("find:database", { entity: "users", query: { id } }).its("balance");

describe("Core journey: bank account + payment", () => {
  let sender: User;
  let receiver: User;

  beforeEach(() => {
    cy.resetDb();
    cy.seedUsers().then((users) => {
      [sender, receiver] = users;
    });
    cy.then(() => cy.signIn(sender.username));
  });

  it("adds a bank account and sends a payment that moves money exactly once", () => {
    const bankName = uniqueName("Journey Bank");
    const description = uniqueName("Dinner");
    const amount = 25;

    cy.intercept("POST", `${apiUrl()}/graphql`, (req) => {
      req.alias = `gql${req.body.operationName}`;
    });
    cy.intercept("POST", `${apiUrl()}/transactions`).as("createTransaction");

    // --- Add a bank account through the UI -------------------------------
    cy.visit("/bankaccounts");
    cy.byTest("bankaccount-new").click();
    cy.byTest("bankaccount-bankName-input").find("input").type(bankName);
    cy.byTest("bankaccount-routingNumber-input").find("input").type("987654321");
    cy.byTest("bankaccount-accountNumber-input").find("input").type("123456789");
    cy.byTest("bankaccount-submit").click();

    cy.wait("@gqlCreateBankAccount").its("response.body.errors").should("not.exist");
    cy.location("pathname").should("eq", "/bankaccounts");
    cy.byTest("bankaccount-list").should("contain.text", bankName);

    // --- Pay another user -------------------------------------------------
    balanceOf(sender.id).as("senderBefore");
    balanceOf(receiver.id).as("receiverBefore");

    cy.byTest("nav-top-new-transaction").click();
    cy.byTest("user-list-search-input").type(receiver.firstName);
    cy.byTest(`user-list-item-${receiver.id}`).should("be.visible").click();
    cy.byTest("transaction-create-amount-input").find("input").type(String(amount));
    cy.byTest("transaction-create-description-input").find("input").type(description);
    cy.byTest("transaction-create-submit-payment").click();

    cy.wait("@createTransaction").then(({ request, response }) => {
      expect(response!.statusCode).to.eq(200);
      expect(request.body).to.include({
        transactionType: "payment",
        receiverId: receiver.id,
        description,
      });
    });

    // --- Verify where the app shows it ------------------------------------
    cy.contains("h2", `Paid $${amount}.00 for ${description}`).should("be.visible");
    cy.byTest("new-transaction-return-to-transactions").click();
    cy.byTest("nav-personal-tab").click();
    cy.byTest("transaction-list")
      .contains("[data-test^=transaction-item-]", description)
      .within(() => {
        cy.contains(`${sender.firstName} ${sender.lastName}`);
        cy.contains("paid");
        cy.contains(`${receiver.firstName} ${receiver.lastName}`);
        cy.contains(`-$${amount}.00`);
      });

    // --- Verify the money moved exactly once ------------------------------
    cy.get<number>("@senderBefore").then((before) =>
      balanceOf(sender.id).should("eq", before - amount * 100)
    );
    cy.get<number>("@receiverBefore").then((before) =>
      balanceOf(receiver.id).should("eq", before + amount * 100)
    );
  });

  // Two separate defects show up in one payment of $10.50. The backend part (D12)
  // is pinned directly at the API in api/rest-payments.spec.ts; this test pins
  // what the user SEES, so each fix flips exactly one assertion.
  //
  // EXPECTED: every screen says $10.50 (or the form refuses cents up front).
  // ACTUAL:
  //   - D13 (frontend): the confirmation runs parseInt() on the typed amount, so
  //     it says $10.00 even though the UI sent "10.50" - and would keep saying
  //     $10.00 after D12 is fixed.
  //   - D12 (backend, as seen in the UI): the feed shows the stored -$10.00.
  it("DEFECT D12 + D13: a $10.50 payment is shown to the user as $10.00", () => {
    const description = uniqueName("Cents");
    cy.intercept("POST", `${apiUrl()}/transactions`).as("createTransaction");

    cy.visit("/transaction/new");
    cy.byTest("user-list-search-input").type(receiver.firstName);
    cy.byTest(`user-list-item-${receiver.id}`).should("be.visible").click();
    cy.byTest("transaction-create-amount-input").find("input").type("10.50");
    // What the user sees before paying: $10.50.
    cy.byTest("transaction-create-amount-input").find("input").should("have.value", "$10.50");
    cy.byTest("transaction-create-description-input").find("input").type(description);
    cy.byTest("transaction-create-submit-payment").click();

    cy.wait("@createTransaction")
      .its("request.body.amount")
      .then((amount) => expect(amount, "the UI sends the full amount").to.eq("10.50"));

    // D13: client-side parseInt on the typed value.
    cy.contains("h2", `Paid $10.00 for ${description}`).should("be.visible");

    // D12 as the user sees it: the feed renders the server's stored amount.
    cy.byTest("new-transaction-return-to-transactions").click();
    cy.byTest("nav-personal-tab").click();
    cy.byTest("transaction-list")
      .contains("[data-test^=transaction-item-]", description)
      .should("contain.text", "-$10.00");
  });
});
