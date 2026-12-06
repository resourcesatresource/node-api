#!/usr/bin/env node
// Run with application writes stopped. Defaults to a read-only inventory.
const fs = require("fs");
const mongoose = require("mongoose");
const config = require("config");
const { Customer } = require("../models/customer");
const { planMerge } = require("../services/customer-reconciliation");

async function main() {
  const apply = process.argv.includes("--apply");
  const backupArg = process.argv.find((arg) => arg.startsWith("--backup="));
  if (apply && !backupArg) throw new Error("--apply requires --backup=<new file path> and stopped application writes");
  const key = process.env.NODE_ENV === "production" ? "prodDatabaseUrl" : "databaseUrl";
  await mongoose.connect(config.get(key), { autoIndex: false });
  const groups = await Customer.aggregate([
    { $group: { _id: "$userId", count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $sort: { _id: 1 } },
  ]);
  const plans = [];
  const backup = [];
  for (const group of groups) {
    const records = await Customer.collection.find({ userId: group._id }).toArray();
    backup.push(...records);
    const plan = planMerge(records);
    plans.push(plan);
    console.log(JSON.stringify({ userId: String(group._id), canonicalId: String(plan.canonical._id), records: records.length, connections: plan.connections.length, conflicts: plan.conflicts }));
  }
  if (!apply) {
    console.log(`Dry run: ${plans.length} duplicate user(s). No data changed.`);
    return;
  }
  if (plans.some((plan) => plan.conflicts.length)) throw new Error("Conflicts found; resolve them before applying any changes.");
  fs.writeFileSync(backupArg.slice("--backup=".length), JSON.stringify(backup, null, 2), { flag: "wx", mode: 0o600 });
  for (const plan of plans) {
    // Updating first makes an interrupted run recoverable; preserve all source records until then.
    await Customer.collection.updateOne({ _id: plan.canonical._id }, { $set: { ...plan.fields, connections: plan.connections } });
    await Customer.collection.deleteMany({ _id: { $in: plan.duplicates.map((record) => record._id) } });
  }
  await Customer.collection.createIndex({ userId: 1 }, { unique: true, name: "customer_userId_unique" });
  console.log(`Reconciled ${plans.length} user(s) and created unique userId index.`);
}

if (require.main === module) main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
