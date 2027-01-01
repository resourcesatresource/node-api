// Exercise the real HTTP routes and middleware with isolated in-memory records.
process.env.PRIVATE_JWT_KEY = "isolated-role-test-key";
process.env.PROJECT_SUPER_USER = "super@example.test";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");
const { User } = require("../models/user");
const { Genre } = require("../models/genre");
const api = require("../startup/routes/api");
const error = require("../middleware/error");

test("HTTP authorization follows current roles and genre ownership", async (t) => {
  const users = [
    { _id: "507f1f77bcf86cd799439011", email: "user@example.test", name: "User", isAdmin: false },
    { _id: "507f1f77bcf86cd799439012", email: "admin@example.test", name: "Admin", isAdmin: true },
    { _id: "507f1f77bcf86cd799439013", email: "super@example.test", name: "Super", isAdmin: true },
  ];
  users.forEach((u,i)=>{u.verifiedAt=new Date();u.superUser=i===2});
  const genreId = "507f1f77bcf86cd799439014";
  const genre = { _id: genreId, name: "Drama", author: users[0]._id, save: async function () { return this; } };
  const original = { userFindOne: User.findOne, userFind: User.find, genreFindOne: Genre.findOne, genreFindById: Genre.findById, genreDelete: Genre.findByIdAndDelete };
  User.findOne = async ({ _id }) => users.find((user) => user._id === _id) || null;
  User.find = async () => users;
  Genre.findOne = async () => genre;
  Genre.findById = async () => genre;
  Genre.findByIdAndDelete = async () => genre;
  const app = express();
  app.use(express.json());
  app.use("/api", api);
  app.use(error);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => {
    server.close();
    User.findOne = original.userFindOne; User.find = original.userFind;
    Genre.findOne = original.genreFindOne; Genre.findById = original.genreFindById; Genre.findByIdAndDelete = original.genreDelete;
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const tokens = new Map(users.map((user) => [user.email, jwt.sign({ _id:user._id, email: user.email }, process.env.PRIVATE_JWT_KEY)]));
  const token = (user) => tokens.get(user.email);
  const request = (path, user, method = "GET", body) => fetch(base + path, { method, headers: { "Content-Type": "application/json", ...(user ? { "x-auth-token": token(user) } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  for (const [user, role] of users.map((u, i) => [u, ["user", "admin", "superUser"][i]])) {
    const response = await request("/auth/verify-token", null, "POST", { token: token(user) });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.user.role, role);
    assert.equal(data.user.isAdmin, user.isAdmin);
    assert.equal((await request("/users", user)).status, role === "superUser" ? 200 : 403);
  }
  assert.equal((await request("/users", null)).status, 401);
  assert.equal((await request(`/genres/${genreId}`, users[0], "PUT", { name: "Comedy" })).status, 200);
  assert.equal((await request(`/genres/${genreId}`, users[1], "PUT", { name: "Comedy" })).status, 403);
  assert.equal((await request(`/genres/${genreId}`, users[1], "DELETE")).status, 200);
  assert.equal((await request(`/genres/${genreId}`, users[2], "DELETE")).status, 200);
  users[1].isAdmin = false;
  assert.equal((await (await request("/auth/verify-token", null, "POST", { token: token(users[1]) })).json()).user.role, "user");
  assert.equal((await request(`/genres/${genreId}`, users[1], "DELETE")).status, 403);
  users[1].isAdmin = true;
  assert.equal((await (await request("/auth/verify-token", null, "POST", { token: token(users[1]) })).json()).user.role, "admin");
});
