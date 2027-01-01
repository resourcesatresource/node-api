require("dotenv").config();
const mongoose = require("mongoose");
const config = require("config");
const Joi = require("joi");
const { normalize } = require("../services/verification");

async function migrate(
  collection,
  apply = false,
  superEmail = config.get("config.project.superuser"),
) {
  const users = await collection
    .find(
      {},
      {
        projection: {
          email: 1,
          formerKey: 1,
          sessionVersion: 1,
          requests: 1,
          superUser: 1,
          isAdmin: 1,
        },
      },
    )
    .toArray();
  const ids = new Map(),
    issues = [];
  for (const user of users) {
    if (!user.email && user.formerKey) continue;
    if (
      typeof user.email !== "string" ||
      Joi.string().trim().email().validate(user.email).error
    ) {
      issues.push("Invalid or missing address on " + user._id);
      continue;
    }
    const email = normalize(user.email);
    if (ids.has(email))
      issues.push("Duplicate on " + ids.get(email) + " and " + user._id);
    ids.set(email, user._id);
  }
  const established = users.filter((u) => u.superUser);
  if (established.length > 1) issues.push("Multiple superusers");
  const root =
    established[0] ||
    users.find(
      (u) =>
        typeof u.email === "string" &&
        superEmail &&
        normalize(u.email) === normalize(superEmail) &&
        u.isAdmin,
    );
  if (users.length && superEmail && (!root || !root.isAdmin))
    issues.push(
      "Cannot resolve configured superuser to an existing administrator",
    );
  const writes = [];
  for (const u of users) {
    const changes = {};
    if (typeof u.email === "string" && normalize(u.email) !== u.email)
      changes.email = normalize(u.email);
    if (u.sessionVersion == null) changes.sessionVersion = 0;
    if (u === root && !u.superUser) changes.superUser = true;
    if (u.requests?.some((r) => !r.requesterId)) {
      changes.requests = u.requests.map((r) => {
        if (r.requesterId) return r;
        const requesterId = ids.get(normalize(r.requesterEmailId || ""));
        if (!requesterId) issues.push("Unresolved request " + r._id);
        return { _id: r._id, timestamp: r.timestamp, requesterId };
      });
    }
    if (Object.keys(changes).length)
      writes.push({
        updateOne: { filter: { _id: u._id }, update: { $set: changes } },
      });
  }
  if (issues.length) throw Error(issues.join("\n"));
  const index = (await collection.indexes()).find(
    (i) => i.key.email === 1 && Object.keys(i.key).length === 1,
  );
  if (apply) {
    if (writes.length) await collection.bulkWrite(writes);
    if (index && (!index.sparse || !index.unique))
      await collection.dropIndex(index.name);
    await collection.createIndex({ email: 1 }, { unique: true, sparse: true });
    await collection.createIndex(
      { formerKey: 1 },
      { unique: true, sparse: true },
    );
  }
  return {
    apply,
    accounts: users.length,
    changed: writes.length,
    replaceEmailIndex: !index?.sparse || !index?.unique,
  };
}
async function connect() {
  await mongoose.connect(
    config.get(
      process.env.NODE_ENV === "production" ? "prodDatabaseUrl" : "databaseUrl",
    ),
    { autoIndex: false, autoCreate: false },
  );
}
if (require.main === module) {
  connect()
    .then(() =>
      migrate(
        mongoose.connection.collection("users"),
        process.argv.includes("--apply"),
      ),
    )
    .then(console.log)
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}
module.exports = { migrate, connect };
