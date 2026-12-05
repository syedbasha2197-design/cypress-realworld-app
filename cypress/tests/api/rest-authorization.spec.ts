/**
 * REST authorization for bank accounts. GraphQL is the focus of this suite,
 * but the same data is also served by REST (`/bankAccounts`), and an
 * authorization gap there exposes exactly what the GraphQL tests protect.
 *
 * Same pattern as the GraphQL authz spec: two real sessions, cookies passed
 * explicitly, DB re-seeded per test.
 */
import { BankAccount, User } from "../../../src/models";
import { apiUrl } from "../../support/rwa-commands";

const getAccount = (id: string, cookie: string) =>
  cy.request({
    url: `${apiUrl()}/bankAccounts/${id}`,
    headers: { cookie },
    failOnStatusCode: false,
  });

describe("REST bank accounts: authorization between users", () => {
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
    // Use Alice's seeded account: real, committed data rather than one we create.
    cy.then(() =>
      cy
        .task<BankAccount>("find:database", {
          entity: "bankaccounts",
          query: { userId: alice.id, isDeleted: false },
        })
        .then((a) => {
          expect(a, "Alice has a seeded bank account").to.exist;
          alicesAccount = a;
        })
    );
  });

  it("the owner can read their own bank account (control)", () => {
    getAccount(alicesAccount.id, aliceCookie).then((res) => {
      expect(res.status).to.eq(200);
      expect(res.body.account).to.include({ id: alicesAccount.id, userId: alice.id });
    });
  });

  // EXPECTED: 403 or 404 (404 avoids confirming the id exists), and no account data.
  // ACTUAL (D4): 200 with Alice's full account and routing numbers. The route
  // looks the account up by id only, with no owner check.
  // Pinned as current behaviour; flip to `expect(res.status).to.be.oneOf([403, 404])`
  // and `expect(res.body).not.to.have.property("account")` when fixed.
  it("DEFECT D4: another user CAN read a bank account by id, including full numbers (IDOR)", () => {
    getAccount(alicesAccount.id, bobCookie).then((res) => {
      expect(res.status, "D4: request is not rejected").to.eq(200);
      expect(res.body.account, "D4: Bob receives Alice's account").to.include({
        id: alicesAccount.id,
        userId: alice.id,
        accountNumber: alicesAccount.accountNumber,
        routingNumber: alicesAccount.routingNumber,
      });
      expect(res.body.account.userId, "the account is not Bob's").not.to.eq(bob.id);
    });
  });

  // Same missing owner check on DELETE, which is worse than reading.
  // EXPECTED: 403/404 and Alice's account untouched.
  // ACTUAL (D4): 200, and Alice's account is soft-deleted by Bob.
  it("DEFECT D4: another user CAN delete a bank account by id (IDOR)", () => {
    cy.request({
      method: "DELETE",
      url: `${apiUrl()}/bankAccounts/${alicesAccount.id}`,
      headers: { cookie: bobCookie },
      failOnStatusCode: false,
    })
      .its("status")
      .should("eq", 200);

    cy.task<BankAccount>("find:database", {
      entity: "bankaccounts",
      query: { id: alicesAccount.id },
    }).should((a) => {
      expect(a.userId, "still Alice's account").to.eq(alice.id);
      expect(a.isDeleted, "D4: Bob deleted Alice's account").to.eq(true);
    });
  });

  it("requires a session at all (control)", () => {
    cy.clearCookie("connect.sid");
    cy.request({ url: `${apiUrl()}/bankAccounts/${alicesAccount.id}`, failOnStatusCode: false })
      .its("status")
      .should("eq", 401);
  });
});

/**
 * Sensitive data in auth responses. A bcrypt hash is not the password, but it
 * must never leave the server: it enables offline brute-force of weak
 * passwords (and every seed user has the same password).
 */
describe("REST auth responses: password hash exposure", () => {
  const BCRYPT = /^\$2[aby]\$\d{2}\$.{53}$/;
  let user: User;

  beforeEach(() => {
    cy.resetDb();
    cy.clearCookie("connect.sid");
    cy.seedUsers().then((users) => (user = users[0]));
  });

  const login = () =>
    cy.env(["defaultPassword"]).then(({ defaultPassword }) =>
      cy.request("POST", `${apiUrl()}/login`, {
        type: "LOGIN",
        username: user.username,
        password: defaultPassword,
      })
    );

  // EXPECTED: the login response carries only what the UI needs (id, names,
  // username, avatar, balance...), never `password`.
  // ACTUAL (D11): the full user record is returned, including the bcrypt hash.
  // Pinned as current behaviour; flip to `not.to.have.property("password")` when fixed.
  it("DEFECT D11: POST /login returns the user's bcrypt password hash", () => {
    login().then((res) => {
      expect(res.status).to.eq(200);
      expect(res.body.user.id).to.eq(user.id);
      expect(res.body.user, "D11: hash in login response")
        .to.have.property("password")
        .that.matches(BCRYPT);
    });
  });

  // Same leak on the endpoint the app calls on every page load to restore the
  // session. The app also persists its auth state, user included, to localStorage
  // (authMachine.ts), so the hash outlives the page.
  it("DEFECT D11: GET /checkAuth also returns the bcrypt password hash", () => {
    login();
    cy.request(`${apiUrl()}/checkAuth`).then((res) => {
      expect(res.body.user.id).to.eq(user.id);
      expect(res.body.user, "D11: hash in checkAuth response")
        .to.have.property("password")
        .that.matches(BCRYPT);
    });
  });

  // Control: the app CAN filter user data. The public profile endpoint returns
  // only display fields, which shows the intended pattern.
  it("public profile exposes only display fields (control)", () => {
    login();
    cy.seedUsers().then((users) => {
      const other = users[1];
      cy.request(`${apiUrl()}/users/profile/${other.username}`).its("body.user").should("deep.eq", {
        firstName: other.firstName,
        lastName: other.lastName,
        avatar: other.avatar,
      });
    });
  });
});
