/**
 * Payment amounts at the API layer. The UI test (ui/core-journey.spec.ts) shows
 * what the user sees; this spec pins what the backend stores and moves, without
 * any frontend code in the way.
 */
import { User } from "../../../src/models";
import { apiUrl } from "../../support/rwa-commands";

const balanceOf = (id: string) =>
  cy.task<User>("find:database", { entity: "users", query: { id } }).its("balance");

describe("REST payments: amount handling", () => {
  let sender: User;
  let receiver: User;
  let cookie: string;

  beforeEach(() => {
    cy.resetDb();
    cy.seedUsers().then((users) => {
      [sender, receiver] = users;
      cy.apiSession(sender.username).then((c) => (cookie = c));
    });
  });

  const pay = (amount: string | number, description: string) =>
    cy.request({
      method: "POST",
      url: `${apiUrl()}/transactions`,
      headers: { cookie },
      body: { transactionType: "payment", receiverId: receiver.id, amount, description },
    });

  it("a whole-dollar payment moves exactly that amount (control)", () => {
    balanceOf(sender.id).as("senderBefore");
    balanceOf(receiver.id).as("receiverBefore");

    pay("10", "whole").its("body.transaction.amount").should("eq", 1000);

    cy.get<number>("@senderBefore").then((b) => balanceOf(sender.id).should("eq", b - 1000));
    cy.get<number>("@receiverBefore").then((b) => balanceOf(receiver.id).should("eq", b + 1000));
  });

  // EXPECTED: 1050 cents stored and moved, or a 400 rejecting fractional input.
  // ACTUAL (D12): backend/validators.ts:87 `body("amount").isNumeric().trim().toInt()`
  // truncates "10.50" to 10 before the handler runs, so 1000 cents are stored and
  // moved with a 200 and no warning. Pinned as current behaviour; flip when fixed.
  it("DEFECT D12: cents are silently truncated: 10.50 is stored and moved as 1000 cents", () => {
    balanceOf(sender.id).as("senderBefore");
    balanceOf(receiver.id).as("receiverBefore");

    pay("10.50", "cents").then((res) => {
      expect(res.status, "accepted, not rejected").to.eq(200);
      expect(res.body.transaction.amount, "D12: stored cents").to.eq(1000);
    });

    cy.get<number>("@senderBefore").then((b) => balanceOf(sender.id).should("eq", b - 1000));
    cy.get<number>("@receiverBefore").then((b) => balanceOf(receiver.id).should("eq", b + 1000));
  });
});
