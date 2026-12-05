/**
 * Captures the GraphQL contract as a *client* sees it (via introspection on the
 * running API), not by copying backend/graphql/schema.graphql. That way the
 * snapshot reflects what is actually served, including anything the server
 * adds or drops at runtime.
 *
 * Usage (API must be running on :3001):
 *   node cypress/scripts/snapshot-graphql-schema.cjs
 *
 * Re-run this ONLY for an intentional, reviewed contract change; the diff of
 * cypress/fixtures/graphql/schema.contract.graphql is the review artefact.
 */
const fs = require("fs");
const path = require("path");
const { getIntrospectionQuery, buildClientSchema, printSchema } = require("graphql");

const API = process.env.API_URL || "http://localhost:3001";
const out = path.join(__dirname, "..", "fixtures", "graphql", "schema.contract.graphql");

(async () => {
  const res = await fetch(`${API}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: getIntrospectionQuery() }),
  });
  const { data, errors } = await res.json();
  if (errors) throw new Error(JSON.stringify(errors));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, printSchema(buildClientSchema(data)) + "\n");
  console.log(`Wrote ${out}`);
})();
