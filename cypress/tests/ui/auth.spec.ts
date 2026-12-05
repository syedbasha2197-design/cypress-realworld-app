/**
 * Sign-in. The happy path is exercised by every other UI spec through
 * cy.signIn (cy.session), so here we focus on the failure path and on the
 * session itself being real (server-side), not just client state.
 */
import { User } from "../../../src/models";
import { apiUrl } from "../../support/rwa-commands";

describe("Sign in", () => {
  let user: User;

  beforeEach(() => {
    cy.resetDb();
    cy.seedUsers().then((users) => (user = users[0]));
  });

  it("rejects a wrong password, shows an error and stays signed out", () => {
    cy.intercept("POST", `${apiUrl()}/login`).as("login");
    cy.visit("/signin");

    cy.byTest("signin-username").find("input").type(user.username);
    cy.byTest("signin-password").find("input").type("definitely-wrong");
    cy.byTest("signin-submit").click();

    cy.wait("@login").its("response.statusCode").should("eq", 401);
    cy.byTest("signin-error")
      .should("be.visible")
      .and("have.text", "Username or password is invalid");
    cy.location("pathname").should("eq", "/signin");
    // The server must not have created a session either.
    cy.request({ url: `${apiUrl()}/checkAuth`, failOnStatusCode: false })
      .its("status")
      .should("eq", 401);
  });

  it("signs in and the session is recognised by the API", () => {
    cy.signIn(user.username);
    cy.visit("/");
    cy.byTest("sidenav-username").should("have.text", `@${user.username}`);
    cy.request(`${apiUrl()}/checkAuth`).its("body.user.id").should("eq", user.id);
  });

  it("signing out ends the server session, not just the UI state", () => {
    cy.signIn(user.username);
    cy.visit("/");
    cy.byTest("sidenav-signout").click();
    cy.location("pathname").should("eq", "/signin");
    cy.request({ url: `${apiUrl()}/checkAuth`, failOnStatusCode: false })
      .its("status")
      .should("eq", 401);
  });
});
