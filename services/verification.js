const mongoose = require("mongoose");
const crypto = require("crypto");
const config = require("config");
const { User } = require("../models/user");
const mail = require("./nodemailer");
const { compareHash, generateHash } = require("./bcrypt");

const Challenge = mongoose.model(
  "EmailChallenge",
  new mongoose.Schema({
    challengeId: { type: String, unique: true },
    digest: String,
    target: String,
    purpose: String,
    owner: mongoose.ObjectId,
    version: Number,
    attempts: Number,
    expires: { type: Date, expires: 0 },
    slot: { type: String, unique: true },
  }),
);
const Limit = mongoose.model(
  "EmailLimit",
  new mongoose.Schema({
    _id: String,
    count: Number,
    expires: { type: Date, expires: 0 },
  }),
);
const key = (...parts) =>
  crypto
    .createHmac("sha256", config.get("jwtprivatekey"))
    .update(JSON.stringify(parts))
    .digest("hex");
const normalize = (email) => email.trim().toLowerCase();
function fail(status, message, id) {
  throw Object.assign(new Error(message), { status, id, publicError: true });
}
function endpoint(handler) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (e) {
      if (e.publicError)
        return res.status(e.status).json({ message: e.message, id: e.id });
      if (e.code === 11000)
        return res
          .status(409)
          .json({ message: "Address or request already in use." });
      console.error("Email operation failed", e.name, e.code);
      res.status(503).json({
        message: "Unable to complete verification. Please try again.",
      });
    }
  };
}

async function limit(scope, value, max, seconds) {
  const bucket = Math.floor(Date.now() / (seconds * 1000));
  const r = await Limit.findOneAndUpdate(
    { _id: key(scope, value, bucket) },
    {
      $inc: { count: 1 },
      $setOnInsert: { expires: new Date((bucket + 1) * seconds * 1000) },
    },
    { new: true, upsert: true },
  );
  if (r.count > max) fail(429, "Too many attempts. Please try again later.");
}

async function request(req, res) {
  const { purpose, password, formerEmail, invitation } = req.body;
  const target = normalize(req.body.email);
  await limit("ip", req.ip, 40, 600);
  await limit("target", target, 8, 3600);
  let owner = req.user;
  if (purpose === "recover") {
    const former = normalize(formerEmail);
    await limit("recover", former, 6, 600);
    owner = await User.findOne({ formerKey: key("former", former) });
    if (
      !owner ||
      former === target ||
      !(await compareHash(password, owner.password))
    )
      fail(400, "Check your previous account details or contact support.");
  }
  if (purpose === "support") {
    owner = await User.findOne({
      "support.digest": key("support", invitation),
      "support.expires": { $gt: new Date() },
      "support.address": target,
      verifiedAt: null,
    });
    if (!owner) fail(400, "Invalid or expired recovery invitation.");
  }
  if (purpose === "account") {
    if (target === owner.email && owner.verifiedAt)
      fail(400, "This address is already verified.");
    if (
      target !== owner.email &&
      (!password || !(await compareHash(password, owner.password)))
    )
      fail(400, "Check your current password.");
  }
  const slot = key("slot", purpose, owner ? String(owner._id) : target);
  const code = String(crypto.randomInt(1000000)).padStart(6, "0");
  const id = crypto.randomBytes(24).toString("hex");
  const now = Date.now();
  const lifetime = 10 * 60 * 1000,
    cooldown = 60 * 1000;
  // Cool down each destination separately. Switching addresses replaces the
  // account's previous challenge, including the code sent to a typo.
  const cooldownId = key("resend", slot, target);
  const until = new Date(now + cooldown);
  try {
    await Limit.updateOne(
      { _id: cooldownId, expires: { $lte: new Date(now) } },
      { $set: { expires: until } },
      { upsert: true },
    );
    await Challenge.findOneAndUpdate(
      { slot },
      {
        $set: {
          digest: key("otp", id, code),
          target,
          purpose,
          owner: owner?._id,
          version: owner?.sessionVersion ?? 0,
          attempts: 0,
          expires: new Date(now + lifetime),
          challengeId: id,
        },
      },
      { upsert: true },
    );
  } catch (e) {
    if (e.code === 11000)
      fail(429, "Wait one minute before requesting another code.");
    throw e;
  }
  const reason = {
    signup: "create an account",
    recover: "recover your previous account",
    account: "verify your email",
    support: "complete account recovery",
  }[purpose];
  try {
    await mail.sendEmail(
      target,
      "Verify your email",
      "Use this code to " +
        reason +
        ": " +
        code +
        ". It expires in 10 minutes. Never share this code. If you did not request it, ignore this message.",
    );
  } catch {
    await Challenge.deleteOne({ challengeId: id });
    await Limit.deleteOne({ _id: cooldownId, expires: until });
    fail(503, "Could not send your code. Check the address and try again.");
  }
  res.json({ challengeId: id });
}

async function redeem(body, purpose, owner, action) {
  const { challengeId, code } = body;
  if (!challengeId || !code) fail(400, "Request a verification code first.");
  const filter = {
    challengeId,
    purpose,
    expires: { $gt: new Date() },
    attempts: { $lt: 5 },
  };
  if (owner) filter.owner = owner._id;
  if (body.email) filter.target = normalize(body.email);
  const digest = key("otp", challengeId, code);
  const invalid = () =>
    fail(400, "Code is incorrect or expired. Request a new code if needed.");
  const found = await Challenge.findOne(filter);
  if (!found || found.digest !== digest) {
    await Challenge.updateOne(
      { ...filter, digest: { $ne: digest } },
      { $inc: { attempts: 1 } },
    );
    invalid();
  }
  let result;
  await mongoose.connection.transaction(async (session) => {
    const proof = await Challenge.findOneAndDelete(
      { ...filter, _id: found._id, digest, expires: { $gt: new Date() } },
      { session },
    );
    if (!proof) invalid();
    result = await action(proof, session);
  });
  return result;
}

const invalidate = {
  $inc: { sessionVersion: 1 },
  $unset: { reset_token: 1, support: 1 },
};
// Run in the same transaction as assigning the verified address.
async function releaseAddress(email, ownerId, reclaim, session) {
  const old = await User.findOne({ email }).session(session);
  if (old && !old._id.equals(ownerId)) {
    if (
      old.verifiedAt ||
      process.env.EMAIL_COMPAT === "true" ||
      process.env.EMAIL_RECLAIM !== "true"
    )
      fail(409, "This address is in use. Sign in or contact support.");
    if (!reclaim)
      fail(
        409,
        "An unverified account uses this address. Confirm that you want to claim it without transferring any data.",
        "confirmReclaim",
      );
    const result = await User.updateOne(
      { _id: old._id, email, verifiedAt: null },
      {
        ...invalidate,
        $unset: { ...invalidate.$unset, email: 1 },
        $set: { formerKey: key("former", email) },
      },
      { session },
    );
    if (!result.modifiedCount) fail(409, "The address is no longer available.");
  }
}

async function signup(req, res) {
  const { name, password, reclaim } = req.body;
  const email = normalize(req.body.email);

  const user = await redeem(
    req.body,
    "signup",
    null,
    async (proof, session) => {
      await releaseAddress(email, null, reclaim, session);
      const account = new User({
        name,
        email,
        password: await generateHash(password),
        verifiedAt: new Date(),
      });
      return account.save({ session });
    },
  );
  res.json({
    _id: user._id,
    email,
    name,
    isAdmin: false,
    token: user.generateAuthToken(),
  });
}

async function confirm(req, res) {
  const { purpose, newPassword } = req.body;

  const user = await redeem(
    req.body,
    purpose,
    req.user,
    async (proof, session) => {
      const hash =
        purpose === "support" ? await generateHash(newPassword) : undefined;
      const where = { _id: proof.owner, sessionVersion: proof.version };
      if (purpose === "recover") where.formerKey = { $exists: true };
      if (purpose === "support") {
        where["support.digest"] = key("support", req.body.invitation);
        where["support.expires"] = { $gt: new Date() };
        where.verifiedAt = null;
      }
      if (purpose === "account" && proof.target !== req.user.email) {
        await releaseAddress(
          proof.target,
          proof.owner,
          req.body.reclaim,
          session,
        );
      }
      const previous =
        process.env.EMAIL_COMPAT === "true"
          ? await User.findOne(where).select("email").session(session)
          : null;
      const updated = await User.findOneAndUpdate(
        where,
        {
          ...invalidate,
          $unset: { ...invalidate.$unset, formerKey: 1 },
          ...(previous?.email && proof.target !== previous.email
            ? { $addToSet: { retiredEmails: key("retired", previous.email) } }
            : {}),
          $set: {
            email: proof.target,
            verifiedAt: new Date(),
            ...(hash && { password: hash }),
          },
        },
        { new: true, session },
      );
      if (!updated) fail(409, "Account changed. Start again.");
      return updated;
    },
  );
  if (req.user?.verifiedAt && req.user.email !== user.email) {
    await mail
      .sendEmail(
        req.user.email,
        "Email address changed",
        "Your account email has changed. Contact support if you did not authorize this change.",
      )
      .catch(() => console.error("Email change notification failed"));
  }
  res.json({
    token: user.generateAuthToken(),
    user: {
      _id: user._id,
      email: user.email,
      name: user.name,
      isAdmin: user.isAdmin,
    },
  });
}
module.exports = {
  invalidate,
  endpoint,
  request,
  confirm,
  signup,
  key,
  normalize,
  Challenge,
  Limit,
};
