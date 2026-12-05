require("dotenv").config();
const config = require("config");
const cors = require("cors");

const initDB = require("./startup/db");
const initServices = require("./startup/services");
const initRoute = require("./startup/routes");
const initDocumentation = require("./startup/routes/docs");
const initConfig = require("./startup/config");
const initProductionSetup = require("./startup/prod");

const express = require("express");
const app = express();
app.use(cors());

async function start() {
  initConfig();
  const connection = initDB();
  if (process.env.NODE_ENV === "production") {
    await connection;
  } else {
    connection.catch((error) => console.error("Connection failed", error));
  }

  app.set("trust proxy", 1);

  initServices();
  initProductionSetup(app);
  initRoute(app);
  initDocumentation(app);

  app.all("*", (req, res) => {
    res.status(404).json({ message: "not found" }).end();
  });

  const port = config.get("port") || 3000;
  app.listen({ port, host: process.env.HOST }, () => {
    console.log(`Listening on port ${port}...`);
  });
}

start().catch((error) => {
  console.error("FATAL ERROR: Application startup failed", error.name);
  process.exit(1);
});
