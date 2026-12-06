const test = require("node:test");
const assert = require("node:assert/strict");
const { planMerge } = require("../services/customer-reconciliation");

test("combines connections across customer records without changing their IDs", () => {
  const records = [
    { _id: "b", name: "Sam", bio: "", isGold: false, connections: [{ _id: "one", url: "https://one.example" }] },
    { _id: "a", name: "Sam", bio: "Hello", isGold: false, connections: [{ _id: "two", url: "https://two.example" }, { _id: "three", url: "https://three.example" }] },
  ];
  const plan = planMerge(records);
  assert.equal(plan.canonical._id, "a");
  assert.deepEqual(plan.connections.map((c) => c._id), ["two", "three", "one"]);
  assert.equal(plan.fields.bio, "Hello");
  assert.deepEqual(plan.conflicts, []);
});

test("reports conflicting fields and connections instead of discarding them", () => {
  const plan = planMerge([
    { _id: "a", name: "Sam", connections: [{ _id: "link", url: "https://one.example" }] },
    { _id: "b", name: "Samuel", connections: [{ _id: "link", url: "https://two.example" }] },
  ]);
  assert.deepEqual(plan.conflicts, ["Conflicting name values", "Conflicting connection link"]);
});

test("deduplicates identical connection IDs after an interrupted merge", () => {
  const link = { _id: "link", url: "https://one.example" };
  const plan = planMerge([{ _id: "a", connections: [link] }, { _id: "b", connections: [link] }]);
  assert.equal(plan.connections.length, 1);
  assert.deepEqual(plan.conflicts, []);
});
