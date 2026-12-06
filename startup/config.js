const config = require("config");
module.exports = function () {
  if (process.env.NODE_ENV === "production") {
    if (!config.get("jwtprivatekey") || !config.get("prodDatabaseUrl")) {
      console.error("FATAL ERROR: PRIVATE_JWT_KEY and PRODUCTION_DB_URL are required");
      process.exit(1);
    }
    return;
  }

  if (!config.has("jwtprivatekey") || !config.has("databaseUrl")) {
    console.error("FATAL ERROR: jwtprivatekey and databaseUrl not defined");
    process.exit(1);
  }
};
