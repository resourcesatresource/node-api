process.env.PRIVATE_JWT_KEY = "reset-test-key";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const express = require("express");
const { User } = require("../models/user");
const { Customer } = require("../models/customer");
const api = require("../startup/routes/api");
const error = require("../middleware/error");

test("reset tokens are separate, expire, and are consumed once", async (t) => {
  const secret = "a".repeat(64);
  const hash = crypto.createHash("sha256").update(secret).digest("hex");
  const account = { _id: "507f1f77bcf86cd799439011", email: "a@example.test", reset_token: { token_hash: hash, valid_until: new Date(Date.now() + 60000) } };
  const oldFind = User.findOne;
  const oldUpdate = User.findOneAndUpdate;
  User.findOne = async (filter) => filter.email ? account : (filter["reset_token.token_hash"] === account.reset_token.token_hash && account.reset_token.valid_until > filter["reset_token.valid_until"].$gt ? account : null);
  User.findOneAndUpdate = async (filter, update) => {
    if (filter["reset_token.token_hash"] !== account.reset_token.token_hash || !(account.reset_token.valid_until > filter["reset_token.valid_until"].$gt)) return null;
    account.password = update.$set.password; account.reset_token = {}; return account;
  };
  const app = express(); app.use(express.json()); app.use("/api", api); app.use(error);
  const server = app.listen(0, "127.0.0.1"); await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => { server.close(); User.findOne = oldFind; User.findOneAndUpdate = oldUpdate; });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const post = (path, body) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const session = jwt.sign({ email: account.email }, process.env.PRIVATE_JWT_KEY);
  assert.equal((await post("/auth/verify-token", { token: secret })).ok, false);
  assert.equal((await post("/auth/verify-reset-token", { token: session })).status, 400);
  assert.equal((await post("/auth/reset-password", { validationToken: session, newPassword: "new-password" })).status, 400);
  assert.equal((await post("/auth/verify-reset-token", { token: secret })).status, 200);
  const responses = await Promise.all([post("/auth/reset-password", { validationToken: secret, newPassword: "new-password" }), post("/auth/reset-password", { validationToken: secret, newPassword: "new-password" })]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await post("/auth/verify-reset-token", { token: secret })).status, 400);
  account.reset_token = { token_hash: hash, valid_until: new Date(Date.now() - 1000) };
  assert.equal((await post("/auth/verify-reset-token", { token: secret })).status, 400);
});

test("connection patch preserves omitted fields and permits explicit clearing", async (t) => {
  const original = Customer.findOneAndUpdate;
  let update;
  Customer.findOneAndUpdate = async (filter, value) => { update = value; return { _id: filter.userId }; };
  t.after(() => { Customer.findOneAndUpdate = original; });
  const handler = require("../controller/customers").patchEditConnectionHandler;
  const res = { json() { return this; }, end() { return this; } };
  const req = { params: { id: "507f1f77bcf86cd799439012" }, user: { _id: "507f1f77bcf86cd799439011" }, body: { iconName: "github" } };
  await handler(req, res);
  assert.equal(update.$set["connections.$.iconName"], "github");
  assert.equal(Object.hasOwn(update.$set, "connections.$.name"), false);
  assert.equal(Object.hasOwn(update.$set, "connections.$.description"), false);
  req.body = { description: "", iconName: "" }; await handler(req, res);
  assert.equal(update.$set["connections.$.description"], "");
  assert.equal(update.$set["connections.$.iconName"], "");
});

test("reordering requires the complete owned list and detects concurrent edits", async (t) => {
  const originalFind = Customer.findOne;
  const originalUpdate = Customer.findOneAndUpdate;
  const first = "507f1f77bcf86cd799439012";
  const second = "507f1f77bcf86cd799439013";
  const connections = [{ _id: first, name: "First" }, { _id: second, name: "Second" }];
  let update;
  Customer.findOne = () => ({ lean: async () => ({ _id: "507f1f77bcf86cd799439014", connections }) });
  Customer.findOneAndUpdate = async (filter, value) => { update = { filter, value }; return { connections: value.$set.connections }; };
  t.after(() => { Customer.findOne = originalFind; Customer.findOneAndUpdate = originalUpdate; });
  const handler = require("../controller/customers").patchConnectionOrderHandler;
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  const req = { user: { _id: "507f1f77bcf86cd799439011" }, body: { connectionIds: [second, first] } };
  await handler(req, res);
  assert.deepEqual(res.body.connections.map((c) => c._id), [second, first]);
  assert.equal(update.filter.connections, connections);
  req.body.connectionIds = [first, first]; await handler(req, res); assert.equal(res.statusCode, 400);
  req.body.connectionIds = [first]; await handler(req, res); assert.equal(res.statusCode, 409);
  req.body.connectionIds = [first, second]; Customer.findOneAndUpdate = async () => null;
  await handler(req, res); assert.equal(res.statusCode, 409);
});

test("new session tokens expire after seven days", () => {
  const account = new User({ email: "test@example.test", password: "hashed" });
  const decoded = jwt.verify(account.generateAuthToken(), process.env.PRIVATE_JWT_KEY);
  assert.equal(decoded.exp - decoded.iat, 7 * 24 * 60 * 60);
});


test("connection URLs must use HTTP or HTTPS", () => {
  const { patchConnectionSchema, patchEditConnectionSchema } = require("../validators/customers");
  assert.ok(patchConnectionSchema.validate({ name: "My link", url: "javascript:alert(1)" }).error);
  assert.ok(patchEditConnectionSchema.validate({ url: "ftp://example.test" }).error);
  assert.equal(patchEditConnectionSchema.validate({ url: "https://example.test" }).error, undefined);
});
