const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { User } = require("../models/user");
const { Customer } = require("../models/customer");

function runPre(doc) {
  return new Promise((resolve, reject) => User.schema.s.hooks.execPre("save", doc, (err) => err ? reject(err) : resolve()));
}
function runPost(doc) {
  return new Promise((resolve, reject) => User.schema.s.hooks.execPost("save", doc, [doc], (err) => err ? reject(err) : resolve()));
}

test("customer initialization happens on user creation, not later profile saves", async () => {
  const original = Customer.updateOne;
  const calls = [];
  Customer.updateOne = async (...args) => { calls.push(args); };
  try {
    const user = new User({ name: "Sam", password: "test" });
    await runPre(user);
    await runPost(user);
    assert.equal(calls.length, 1);
    assert.equal(String(calls[0][0].userId), String(user._id));
    assert.equal(calls[0][2].upsert, true);
    user.isNew = false;
    await runPre(user);
    await runPost(user);
    assert.equal(calls.length, 1);
  } finally { Customer.updateOne = original; }
});

test("database setup requires a unique customer userId index", async () => {
  const connect = mongoose.connect;
  const createIndex = Customer.collection.createIndex;
  const config = require("config");
  const get = config.get;
  let index;
  mongoose.connect = async () => {};
  Customer.collection.createIndex = async (...args) => { index = args; };
  config.get = () => "mongodb://example.invalid/test";
  try {
    await require("../startup/db")();
    assert.deepEqual(index, [{ userId: 1 }, { unique: true, name: "customer_userId_unique" }]);
    Customer.collection.createIndex = async () => { throw new Error("duplicate keys"); };
    await assert.rejects(require("../startup/db")(), /duplicate keys/);
  } finally {
    mongoose.connect = connect;
    Customer.collection.createIndex = createIndex;
    config.get = get;
  }
});
