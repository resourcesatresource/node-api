const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("config");
const { getUserRole } = require("../utils/roles");
const { postVerifyAuthTokenHandler } = require("../controller/authentications");

test("verified role matches administrator and stable superuser conditions", async () => {
  const email = config.get("config.project.superuser");
  assert.equal(getUserRole({ email, isAdmin: false }), "user");
  assert.equal(getUserRole({ email: "another@example.com", isAdmin: true }), "admin");
  assert.equal(getUserRole({ email, superUser:true, isAdmin: true }), "superUser");
  let body;
  await postVerifyAuthTokenHandler({ user: { email, superUser:true, isAdmin: true } }, { json: value => { body = value; } });
  assert.equal(body.user.role, "superUser");
  assert.equal(body.user.isAdmin, true);
});
