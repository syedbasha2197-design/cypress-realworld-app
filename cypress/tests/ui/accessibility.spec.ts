/**
 * Accessibility: one automated axe scan on a key page, plus keyboard-only paths
 * through two core flows (sign in, and adding a bank account).
 *
 * Gate: fail on `critical` and `serious` WCAG 2.x A/AA violations; log the rest.
 * An automated scan finds roughly a third of real issues, so this is a floor,
 * not a certification. Screen-reader checks stay manual.
 */
import { BankAccount, User } from "../../../src/models";
import { uniqueName } from "../../support/rwa-commands";

const { TAB } = Cypress.Keyboard.Keys;

/*
 * Native Enter. cy.press(ENTER) in Cypress 16.1.1 / Electron sends the key
 * without the "\r" text a real keyboard produces, so the browser never
 * activates the focused button or link (Tab and Space work; Enter did not -
 * verified). This sends a real Enter through the same DevTools protocol
 * cy.press uses, with the text included, so the browser does its own native
 * activation: no simulated click, no JS shortcut.
 */
const pressEnter = () => {
  const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
  return Cypress.automation("remote:debugger:protocol", {
    command: "Input.dispatchKeyEvent",
    params: { type: "keyDown", text: "\r", unmodifiedText: "\r", ...key },
  }).then(() =>
    Cypress.automation("remote:debugger:protocol", {
      command: "Input.dispatchKeyEvent",
      params: { type: "keyUp", ...key },
    })
  );
};

/**
 * Press Tab, like a keyboard user, until the focused element matches. Fails if
 * it is not reached within `max` presses: an unreachable control is a defect,
 * and an unexpectedly long tab path is worth knowing about. Uses
 * document.activeElement (not cy.focused, which fails when <body> has focus).
 */
const tabUntil = (
  label: string,
  matches: (el: Element) => boolean,
  max = 30,
  pressed = 0
): void => {
  cy.press(TAB);
  cy.document({ log: false }).then((doc) => {
    const el = doc.activeElement!;
    if (matches(el)) {
      Cypress.log({ name: "tabUntil", message: `${label} reached after ${pressed + 1} Tab(s)` });
      return;
    }
    if (pressed + 1 >= max) {
      throw new Error(
        `${label} not reachable with ${max} Tab presses (stuck on <${el.tagName.toLowerCase()}>)`
      );
    }
    tabUntil(label, matches, max, pressed + 1);
  });
};

const named = (name: string) => (el: Element) => el.getAttribute("name") === name;
const dataTest = (id: string) => (el: Element) => el.getAttribute("data-test") === id;

const WCAG = {
  runOnly: { type: "tag" as const, values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
};

const logViolations = (violations: any[]) => {
  cy.task(
    "log",
    violations
      .map((v) => `${v.impact} ${v.id}: ${v.help} (${v.nodes.length} node(s))`)
      .join("\n") || "no violations",
    { log: false }
  );
  violations.forEach((v) =>
    Cypress.log({ name: `a11y ${v.impact}`, message: `${v.id}: ${v.help}` })
  );
};

describe("Accessibility", () => {
  let user: User;

  beforeEach(() => {
    cy.resetDb();
    cy.seedUsers().then((users) => (user = users[0]));
  });

  // Known violation, pinned like the other defects: the footer "Built by
  // Cypress" logo link has no accessible name (D10). Any NEW serious/critical
  // violation changes the list and fails; fixing D10 also fails, prompting
  // the expected list to be emptied.
  const KNOWN_SERIOUS = [{ id: "link-name", href: "https://cypress.io" }];

  it("sign-in page has no critical or serious WCAG A/AA violations beyond known D10", () => {
    cy.visit("/signin");
    cy.byTest("signin-submit").should("be.visible");
    cy.injectAxe();
    cy.window()
      .then((win: any) =>
        win.axe.run(win.document, WCAG).then((results: any) => ({
          all: results.violations,
          // Resolve axe's selector to the element so the pinned entry is readable.
          blocking: results.violations
            .filter((v: any) => ["critical", "serious"].includes(v.impact))
            .flatMap((v: any) =>
              v.nodes.map((n: any) => ({
                id: v.id,
                href: win.document.querySelector(n.target.join(" "))?.getAttribute("href"),
              }))
            ),
        }))
      )
      .then(({ all, blocking }: any) => {
        logViolations(all);
        expect(blocking, "serious/critical violations").to.deep.eq(KNOWN_SERIOUS);
      });
  });

  it("can sign in using only the keyboard", () => {
    cy.visit("/signin");

    // The username field is auto-focused, so a keyboard user can type at once.
    // Waiting for that focus (retry-able) also avoids racing React's autoFocus
    // with the first Tab, which made an earlier version of this test flaky.
    cy.focused().should("have.attr", "name", "username").type(user.username);

    cy.press(TAB);
    cy.focused().should("have.attr", "name", "password");
    cy.env(["defaultPassword"]).then(({ defaultPassword }) => {
      cy.focused().type(defaultPassword, { log: false });
    });

    cy.press(TAB);
    cy.focused().should("have.attr", "name", "remember");

    cy.press(TAB);
    cy.focused().should("have.attr", "data-test", "signin-submit").and("contain.text", "Sign In");
    // A native Enter on the focused submit button.
    cy.wrap(null, { log: false }).then(pressEnter);

    cy.location("pathname").should("eq", "/");
    cy.byTest("sidenav-username").should("have.text", `@${user.username}`);
  });

  it("can add a bank account using only the keyboard", () => {
    const bankName = uniqueName("Keyboard Bank");
    cy.signIn(user.username);
    cy.visit("/bankaccounts");
    cy.byTest("bankaccount-list").should("be.visible");

    // From the top of the page, Tab to the "Create" button and activate it.
    tabUntil("Create link", dataTest("bankaccount-new"));
    cy.focused().should("match", "a"); // a link: only Enter activates it
    cy.wrap(null, { log: false }).then(pressEnter);
    cy.location("pathname").should("eq", "/bankaccounts/new");

    // Tab into the form. Fields must come in visual order: name, routing, account.
    tabUntil("Bank name field", named("bankName"));
    cy.focused().type(bankName);
    cy.press(TAB);
    cy.focused().should("have.attr", "name", "routingNumber").type("987654321");
    cy.press(TAB);
    cy.focused().should("have.attr", "name", "accountNumber").type("123456789");
    cy.press(TAB);
    cy.focused().should("have.attr", "data-test", "bankaccount-submit").and("be.enabled");
    cy.wrap(null, { log: false }).then(pressEnter);

    // Back on the list with the new account, and the API agrees it was saved.
    cy.location("pathname").should("eq", "/bankaccounts");
    cy.byTest("bankaccount-list").should("contain.text", bankName);
    cy.gql<{ listBankAccount: BankAccount[] }>(`{ listBankAccount { bankName userId } }`)
      .its("body.data.listBankAccount")
      .should((list: BankAccount[]) => {
        expect(list.find((a) => a.bankName === bankName)).to.include({ userId: user.id });
      });
  });
});
