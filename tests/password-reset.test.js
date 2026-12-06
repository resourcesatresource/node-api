const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

process.env.NODE_CONFIG_DIR = path.resolve(__dirname, "../config");

const config = require("config");
const { postUserPasswordResetRequestSchema } = require("../validators/users");
const { getResetEmailContent } = require("../controller/authentications/helpers");

test("postUserPasswordResetRequestSchema accepts genre, connectwm, or omitted client", () => {
  const defaultClient = postUserPasswordResetRequestSchema.validate({
    email: "sam@example.com",
  });
  assert.equal(defaultClient.error, undefined);

  const connectwmClient = postUserPasswordResetRequestSchema.validate({
    email: "sam@example.com",
    client: "connectwm",
  });
  assert.equal(connectwmClient.error, undefined);

  const genreClient = postUserPasswordResetRequestSchema.validate({
    email: "sam@example.com",
    client: "genre",
  });
  assert.equal(genreClient.error, undefined);

  const invalidClient = postUserPasswordResetRequestSchema.validate({
    email: "sam@example.com",
    client: "evil",
  });
  assert.ok(invalidClient.error);
});

test("getResetEmailContent selects Movies Genres template by default", () => {
  const { subject, text } = getResetEmailContent("token-123");

  assert.equal(subject, "[Movies Genres]: Password Reset Request");
  assert.match(text, /Movies Genres/);
  assert.ok(
    text.includes(
      `${config.get("frontendUrl").replace(/\/+$/, "")}/reset-password?token=token-123`
    )
  );
});

test("getResetEmailContent selects Connect With Me template for connectwm client", () => {
  const { subject, text } = getResetEmailContent("token-456", "connectwm");

  assert.equal(subject, "[Connect With Me]: Password Reset Request");
  assert.match(text, /Connect With Me/);
  assert.ok(
    text.includes(
      `${config.get("connectwmUrl").replace(/\/+$/, "")}/reset-password?token=token-456`
    )
  );
});
