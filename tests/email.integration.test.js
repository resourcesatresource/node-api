process.env.PRIVATE_JWT_KEY = "integration-key";
process.env.EMAIL_RECLAIM = "true";
delete process.env.EMAIL_COMPAT;
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const express = require("express");
const { User } = require("../models/user");
const { Customer } = require("../models/customer");
const { Challenge, Limit, key } = require("../services/verification");
const { generateHash } = require("../services/bcrypt");

test(
  "OTP signup, account isolation, correction and recovery on a disposable replica set",
  { skip: !process.env.RUN_EMAIL_INTEGRATION },
  async (t) => {
    const { MongoMemoryReplSet } = require("mongodb-memory-server-core");
    const db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    t.after(async () => {
      await mongoose.disconnect();
      await db.stop();
    });
    await mongoose.connect(db.getUri());
    await Promise.all([
      User.init(),
      Customer.init(),
      Challenge.init(),
      Limit.init(),
    ]);
    const inbox = new Map();
    t.mock.method(
      require("../services/nodemailer"),
      "sendEmail",
      async (to, subject, body) => inbox.set(to, body),
    );
    const app = express();
    app.use(express.json());
    app.use("/api", require("../startup/routes/api"));
    app.use(require("../middleware/error"));
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    t.after(() => server.close());
    async function post(path, body, token) {
      const response = await fetch(
        "http://127.0.0.1:" + server.address().port + "/api/" + path,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(token && { "x-auth-token": token }),
          },
          body: JSON.stringify(body),
        },
      );
      return {
        httpStatus: response.status,
        ...(await response.json().catch(() => ({}))),
      };
    }
    async function challenge(body, token) {
      const data = await post("auth/email/request", body, token);
      assert.ok(data.challengeId, JSON.stringify(data));
      return {
        challengeId: data.challengeId,
        code: inbox.get(body.email).match(/\d{6}/)[0],
      };
    }
    const email = "owner@example.com",
      password = "original123",
      name = "Owner";
    const old = await User.create({
      email,
      name,
      password: await generateHash(password),
      isAdmin: true,
    });
    const { migrate } = require("../scripts/migrate-email");
    await User.collection.updateOne(
      { _id: old._id },
      {
        $unset: { sessionVersion: 1 },
        $set: {
          email: "Owner@example.com",
          requests: [{ requesterEmailId: email }],
        },
      },
    );
    assert.equal((await migrate(User.collection, false, email)).changed, 1);
    assert.equal((await migrate(User.collection, true, email)).changed, 1);
    assert.equal((await migrate(User.collection, true, email)).changed, 0);
    const migrated = await User.findById(old._id);
    assert.equal(String(migrated.requests[0].requesterId), String(old._id));
    assert.equal(migrated.superUser, true);
    const token = old.generateAuthToken();
    assert.equal(
      (await post("users/change-password", {}, token)).httpStatus,
      403,
    );
    assert.equal(
      (await post("auth/verify-token", { token })).verificationRequired,
      true,
    );
    await post("auth/request-reset-password", { email });
    assert.equal(inbox.size, 0);
    const signup = { email, name: "New", password: "another123" };
    assert.equal((await post("users", signup)).httpStatus, 400);
    const proof = await challenge({ email, purpose: "signup" });
    assert.equal(
      (
        await post("users", {
          ...signup,
          ...proof,
          code: proof.code === "000000" ? "111111" : "000000",
        })
      ).httpStatus,
      400,
    );
    assert.equal(
      (await post("users", { ...signup, ...proof })).id,
      "confirmReclaim",
    );
    const original = Customer.updateOne;
    Customer.updateOne = async () => {
      throw new Error("simulated outage");
    };
    try {
      assert.equal(
        (await post("users", { ...signup, ...proof, reclaim: true }))
          .httpStatus,
        503,
      );
    } finally {
      Customer.updateOne = original;
    }
    assert.equal(String((await User.findOne({ email }))._id), String(old._id));
    const submit = () => post("users", { ...signup, ...proof, reclaim: true });
    const results = await Promise.all([submit(), submit()]);
    assert.equal(
      results.filter((r) => r.token).length,
      1,
      JSON.stringify(results),
    );
    assert.equal(await Customer.countDocuments(), 2);
    assert.equal((await User.findOne({ email })).isAdmin, false);
    assert.equal((await post("auth/verify-token", { token })).httpStatus, 401);
    const target = "other@example.com";
    const recovery = await challenge({
      purpose: "recover",
      email: target,
      formerEmail: email,
      password,
    });
    const restored = await post("auth/email/confirm", {
      purpose: "recover",
      ...recovery,
    });
    assert.equal(restored.user._id, String(old._id));
    assert.equal(restored.user.isAdmin, true);
    assert.equal(
      (await post("auth/email/confirm", { purpose: "recover", ...recovery }))
        .httpStatus,
      400,
    );
    const corrected = "corrected@example.com";
    const change = await challenge(
      { purpose: "account", email: corrected, password },
      restored.token,
    );
    const changed = await post(
      "auth/email/confirm",
      { purpose: "account", ...change },
      restored.token,
    );
    assert.equal(changed.user.email, corrected);
    assert.equal(
      (await post("auth/verify-token", { token: restored.token })).httpStatus,
      401,
    );
    assert.equal(await Customer.countDocuments(), 2);

    const unverified = await User.create({
      email: "typo@example.com",
      name,
      password: old.password,
    });
    const correctedAddress = "real@example.com";
    const session = unverified.generateAuthToken();
    assert.equal(
      (
        await post(
          "auth/email/request",
          { purpose: "account", email: correctedAddress },
          session,
        )
      ).httpStatus,
      400,
    );
    const fix = await challenge(
      { purpose: "account", email: correctedAddress, password },
      session,
    );
    assert.equal(
      (
        await post(
          "auth/email/confirm",
          { purpose: "account", ...fix },
          changed.token,
        )
      ).httpStatus,
      400,
    );
    const verified = await post(
      "auth/email/confirm",
      { purpose: "account", ...fix },
      session,
    );
    assert.equal(verified.user._id, String(unverified._id));
    assert.equal(inbox.has(unverified.email), false);
    assert.equal(
      (await post("auth/request-reset-password", { email: correctedAddress }))
        .status,
      "OK",
    );
    const reset = inbox.get(correctedAddress).match(/token=([a-f0-9]{64})/)[1];
    assert.equal(
      (await post("auth/verify-reset-token", { token: reset })).status,
      "OK",
    );
    const swap = await challenge(
      { purpose: "account", email: "final@example.com", password },
      verified.token,
    );
    await post(
      "auth/email/confirm",
      { purpose: "account", ...swap },
      verified.token,
    );
    assert.equal(
      (await post("auth/verify-reset-token", { token: reset })).httpStatus,
      400,
    );
    const lost = await User.create({
      email: "lost@example.com",
      name,
      password: old.password,
    });
    const contact = "ticket@example.com";
    await require("../scripts/invite-recovery").invite(
      String(lost._id),
      contact,
      "case-01",
    );
    const invitation = inbox.get(contact).split("\n").pop();
    const support = await challenge({
      purpose: "support",
      email: contact,
      invitation,
    });
    const recovered = await post("auth/email/confirm", {
      purpose: "support",
      ...support,
      invitation,
      newPassword: "new-pass123",
    });
    assert.equal(recovered.user._id, String(lost._id));
    assert.equal(
      (
        await post("auth/email/request", {
          purpose: "support",
          email: contact,
          invitation,
        })
      ).httpStatus,
      400,
    );
    const blocked = "blocked@example.com";
    const attempt = await challenge({ purpose: "signup", email: blocked });
    const wrong = {
      ...signup,
      email: blocked,
      ...attempt,
      code: attempt.code === "999999" ? "000000" : "999999",
    };
    for (let i = 0; i < 5; i++)
      assert.equal((await post("users", wrong)).httpStatus, 400);
    assert.equal(
      (await post("users", { ...wrong, ...attempt })).httpStatus,
      400,
    );
    assert.equal(
      (await post("auth/email/request", { purpose: "signup", email: blocked }))
        .httpStatus,
      429,
    );
    assert.equal(await User.countDocuments({ email: blocked }), 0);
    const fresh = "fresh@example.com";
    const expired = await challenge({ email: fresh, purpose: "signup" });
    await Challenge.updateOne(
      { challengeId: expired.challengeId },
      { $set: { expires: new Date(0) } },
    );
    assert.equal(
      (await post("users", { ...signup, email: fresh, ...expired })).httpStatus,
      400,
    );
    // Advance the resend deadline as well as the OTP expiry.
    await Limit.deleteOne({
      _id: key("resend", key("slot", "signup", fresh), fresh),
    });
    const valid = await challenge({ email: fresh, purpose: "signup" });
    assert.ok(
      (await post("users", { ...signup, email: fresh, ...valid })).token,
    );

    await t.test(
      "correcting a typo replaces its code and preserves both accounts on reclamation",
      async () => {
        const owner = await User.create({
          name,
          email: "wrong@example.com",
          password: old.password,
        });
        const other = await User.create({
          name: "Previous",
          email: "occupied@example.com",
          password: old.password,
          isAdmin: true,
        });
        const count = await Customer.countDocuments();
        const session = owner.generateAuthToken();
        const send = (email) =>
          challenge({ purpose: "account", email, password }, session);
        const confirm = (proof, reclaim = false) =>
          post(
            "auth/email/confirm",
            { purpose: "account", ...proof, reclaim },
            session,
          );
        const typo = await send(owner.email);
        const proof = await send(other.email);
        assert.equal((await confirm(typo)).httpStatus, 400);
        assert.equal(
          (
            await post(
              "auth/email/request",
              { purpose: "account", email: owner.email },
              session,
            )
          ).httpStatus,
          429,
        );
        assert.equal((await confirm(proof)).id, "confirmReclaim");
        assert.equal(
          String((await User.findOne({ email: other.email }))._id),
          String(other._id),
        );
        const claim = await confirm(proof, true);
        assert.equal(claim.user._id, String(owner._id));
        assert.equal(claim.user.isAdmin, false);
        const displaced = await User.findById(other._id);
        assert.ok(displaced.formerKey);
        assert.equal(displaced.email, undefined);
        assert.equal(displaced.isAdmin, true);
        assert.equal(await Customer.countDocuments(), count);
        const protectedProof = await challenge(
          { purpose: "account", email: other.email, password },
          changed.token,
        );
        assert.equal(
          (
            await post(
              "auth/email/confirm",
              { purpose: "account", ...protectedProof, reclaim: true },
              changed.token,
            )
          ).httpStatus,
          409,
        );
        assert.equal(
          String((await User.findOne({ email: other.email }))._id),
          String(owner._id),
        );
      },
    );
    await t.test(
      "legacy moderation is limited to the compatibility window and never follows reused addresses",
      async () => {
        const target = await User.create({
          name,
          email: "pending@example.com",
          password: old.password,
        });
        await User.updateOne(
          { _id: old._id },
          { $push: { requests: { requesterId: target._id } } },
        );
        const moderate = (id, action) =>
          post(
            "users/admin/" + encodeURIComponent(id) + "/" + action,
            {},
            changed.token,
          );
        assert.equal((await moderate(target.email, "grant")).httpStatus, 409);
        process.env.EMAIL_COMPAT = "true";
        try {
          assert.equal((await moderate(target.email, "grant")).httpStatus, 200);
          assert.equal(
            (await moderate(target.email, "revoke")).httpStatus,
            200,
          );
          const session = target.generateAuthToken();
          const proof = await challenge(
            { purpose: "account", email: "moved@example.com", password },
            session,
          );
          const moved = await post(
            "auth/email/confirm",
            { purpose: "account", ...proof },
            session,
          );
          assert.equal(moved.user.email, "moved@example.com");
          const replacement = await User.create({
            name,
            email: target.email,
            password: old.password,
            verifiedAt: new Date(),
          });
          await User.updateOne(
            { _id: old._id },
            { $push: { requests: { requesterId: replacement._id } } },
          );
          assert.equal((await moderate(target.email, "grant")).httpStatus, 409);
          assert.equal((await User.findById(replacement._id)).isAdmin, false);
          assert.equal(
            (await moderate(replacement._id, "grant")).httpStatus,
            200,
          );
          assert.equal(
            (await moderate(target.email, "revoke")).httpStatus,
            409,
          );
          assert.equal((await User.findById(replacement._id)).isAdmin, true);
        } finally {
          delete process.env.EMAIL_COMPAT;
        }
      },
    );
  },
);
