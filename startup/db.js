const mongoose = require("mongoose");
const config = require("config");
const { Customer } = require("../models/customer");

module.exports = async function () {
  const databaseConfig =
    process.env.NODE_ENV === "production" ? "prodDatabaseUrl" : "databaseUrl";
  await mongoose.connect(config.get(databaseConfig));
  // Fail startup if duplicates or an incompatible index prevent enforcement.
  await Customer.collection.createIndex(
    { userId: 1 },
    { unique: true, name: "customer_userId_unique" },
  );
  console.log("Connection successful");
};
