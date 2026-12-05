require("dotenv").config();
const config = require("config");
const cors = require("cors");

const initDB = require("./startup/db");
const initServices = require("./startup/services");
const initRoute = require("./startup/routes");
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

  initServices();
  initRoute(app);
  initProductionSetup(app);

  app.set("view-engine", "ejs");

  app.get("/", (req, res) => {
    res.status(200).render("index.ejs");
  });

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
