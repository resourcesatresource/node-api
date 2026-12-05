const mongoose = require("mongoose");
const config = require("config");

module.exports = async function () {
  const databaseConfig =
    process.env.NODE_ENV === "production" ? "prodDatabaseUrl" : "databaseUrl";
  await mongoose.connect(config.get(databaseConfig));
  console.log("Connection successful");
};
