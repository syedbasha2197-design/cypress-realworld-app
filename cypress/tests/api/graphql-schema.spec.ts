/**
 * Schema contract.
 *
 * How the contract was obtained: introspection against the running API
 * (cypress/scripts/snapshot-graphql-schema.cjs) printed to SDL and committed as
 * cypress/fixtures/graphql/schema.contract.graphql.
 *
 * What it catches: graphql-js `findBreakingChanges` diffs the committed contract
 * against the live schema, so removed/renamed fields or types, changed argument
 * or field types, nullable -> non-null argument changes and new required
 * arguments all fail the test. Purely additive changes (a new optional field)
 * pass, which is what a consumer-driven contract should allow.
 */
import {
  buildClientSchema,
  buildSchema,
  findBreakingChanges,
  getIntrospectionQuery,
} from "graphql";

describe("GraphQL schema contract", () => {
  it("live schema has no breaking changes against the committed contract", () => {
    cy.readFile("cypress/fixtures/graphql/schema.contract.graphql").then((sdl: string) => {
      cy.gql(getIntrospectionQuery(), {}, { cookie: null }).then((res) => {
        expect(res.status).to.eq(200);
        expect(res.body.errors, "introspection errors").to.be.undefined;

        const live = buildClientSchema(res.body.data);
        const breaking = findBreakingChanges(buildSchema(sdl), live);
        expect(
          breaking.map((c) => `${c.type}: ${c.description}`),
          "breaking changes vs contract"
        ).to.deep.eq([]);
      });
    });
  });

  it("pins the nullability the front end depends on", () => {
    // findBreakingChanges treats non-null -> nullable on an *output* field as
    // breaking, but explicit checks document *why* these matter to the UI.
    cy.gql(
      `{ __type(name: "BankAccount") { fields { name type { kind ofType { name } } } } }`,
      {},
      { cookie: null }
    ).then((res) => {
      const fields = res.body.data.__type.fields as Array<{ name: string; type: any }>;
      const id = fields.find((f) => f.name === "id")!;
      // React keys and the delete mutation rely on id always being present.
      expect(id.type.kind).to.eq("NON_NULL");
      expect(id.type.ofType.name).to.eq("ID");
      expect(fields.map((f) => f.name)).to.include.members([
        "bankName",
        "accountNumber",
        "routingNumber",
        "isDeleted",
      ]);
    });
  });
});
