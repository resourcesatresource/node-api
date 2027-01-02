#!/usr/bin/env node
// Defaults to a read-only dry run. Pass --apply to persist missing createdAt values.
const mongoose = require("mongoose");
const config = require("config");
const { Customer } = require("../models/customer");
const { resolveCustomerCreatedAt } = require("../controller/customers/helpers");

async function main() {
  const apply = process.argv.includes("--apply");
  const key = process.env.NODE_ENV === "production" ? "prodDatabaseUrl" : "databaseUrl";
  await mongoose.connect(config.get(key), { autoIndex: false });

  const cursor = Customer.collection.find({
    $or: [{ createdAt: { $exists: false } }, { createdAt: null }],
  });

  let updated = 0;
  let skipped = 0;

  for await (const doc of cursor) {
    const createdAt = resolveCustomerCreatedAt(doc);
    if (!createdAt) {
      skipped += 1;
      console.log(JSON.stringify({ customerId: String(doc._id), status: "skipped" }));
      continue;
    }

    console.log(
      JSON.stringify({
        customerId: String(doc._id),
        userId: doc.userId ? String(doc.userId) : null,
        createdAt: createdAt.toISOString(),
        status: apply ? "updated" : "would-update",
      }),
    );

    if (apply) {
      await Customer.collection.updateOne(
        {
          _id: doc._id,
          $or: [{ createdAt: { $exists: false } }, { createdAt: null }],
        },
        { $set: { createdAt } },
      );
    }
    updated += 1;
  }

  console.log(
    `${apply ? "Updated" : "Dry run:"} ${updated} customer(s), skipped ${skipped}.`,
  );
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}
