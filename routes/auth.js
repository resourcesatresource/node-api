const express = require("express");
const crypto = require("crypto");
const { pick } = require("lodash");

const { User, getByEmail } = require("../models/user");
const { validateInputFields } = require("../validators");
const {
  postUserAuthenticationSchema,
  postUserPasswordResetRequestSchema,
  postUserResetPasswordSchema,
} = require("../validators/users");
const { asyncWrapper } = require("../utils");
const { compareHash, generateHash } = require("../services/bcrypt");
const { sendEmail } = require("../services/nodemailer");
const { throwError } = require("../utils/errors");

const { postVerifyAuthTokenHandler } = require("../controller/authentications");
const { auth } = require("../middleware");
const { CUSTOM_RESPONSE_STATUS } = require("../constants");
const {
  getResetEmailContent,
} = require("../controller/authentications/helpers");

const router = express.Router();

router.post(
  "/",
  asyncWrapper(async (req, res) => {
    validateInputFields(postUserAuthenticationSchema, req.body);

    const { password } = req.body;
    const email = req.body.email.trim().toLowerCase();

    const user = await User.findOne({ email });
    if (!user) {
      throwError("userWithEmailNotExists");
    }

    const isValid = await compareHash(password, user.password);
    if (!isValid) {
      throwError("invalidPassword");
    }

    const secureToken = user.generateAuthToken();

    const response = pick(user, ["_id", "name", "email", "isAdmin"]);

    return res.json({
      secureToken,
      verificationRequired: !user.verifiedAt,
      user: response,
    });
  }),
);

router.post(
  "/request-reset-password",
  asyncWrapper(async (req, res) => {
    validateInputFields(postUserPasswordResetRequestSchema, req.body);

    const { client } = req.body;
    const email = req.body.email.trim().toLowerCase();

    const user = await getByEmail(email);

    if (!user?.verifiedAt) return res.json({ status: "OK" });

    const resetToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto
      .createHash("sha256")
      .update(resetToken)
      .digest("hex");
    const now = new Date();
    const validUntil = new Date(now.getTime() + 60 * 60 * 1000);
    const reserved = await User.findOneAndUpdate(
      {
        _id: user._id,
        email,
        verifiedAt: user.verifiedAt,
        $or: [
          { "reset_token.valid_until": { $exists: false } },
          { "reset_token.valid_until": null },
          { "reset_token.valid_until": { $lte: now } },
        ],
      },
      {
        $set: {
          "reset_token.address": email,
          "reset_token.token_hash": tokenHash,
          "reset_token.valid_until": validUntil,
        },
      },
      { returnDocument: "after" },
    );
    if (!reserved) return res.json({ status: "OK" });
    const { subject, text } = getResetEmailContent(resetToken, client);
    try {
      await sendEmail(email, subject, text);
    } catch (error) {
      await User.updateOne(
        { _id: user._id, "reset_token.token_hash": tokenHash },
        {
          $unset: {
            "reset_token.token_hash": "",
            "reset_token.valid_until": "",
          },
        },
      );
      throw error;
    }

    return res
      .json({
        status: CUSTOM_RESPONSE_STATUS.OK,
      })
      .end();
  }),
);

const resetTokenFilter = (token) => {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
  return {
    verifiedAt: { $type: "date" },
    $expr: { $eq: ["$email", "$reset_token.address"] },
    "reset_token.token_hash": crypto
      .createHash("sha256")
      .update(token)
      .digest("hex"),
    "reset_token.valid_until": { $gt: new Date() },
  };
};

router.post(
  "/verify-reset-token",
  asyncWrapper(async (req, res) => {
    const filter = resetTokenFilter(req.body.token);
    const user = filter && (await User.findOne(filter));
    if (!user)
      return res
        .status(400)
        .json({
          message: "This password reset link is invalid or has expired.",
        });
    return res.json({ status: CUSTOM_RESPONSE_STATUS.OK });
  }),
);

router.post(
  "/reset-password",
  asyncWrapper(async (req, res) => {
    validateInputFields(postUserResetPasswordSchema, req.body);
    const filter = resetTokenFilter(req.body.validationToken);
    if (!filter)
      return res
        .status(400)
        .json({
          message: "This password reset link is invalid or has expired.",
        });
    const password = await generateHash(req.body.newPassword);
    const user = await User.findOneAndUpdate(
      filter,
      {
        $set: { password },
        $inc: { sessionVersion: 1 },
        $unset: {
          "reset_token.token_hash": "",
          "reset_token.valid_until": "",
          "reset_token.expires_at": "",
        },
      },
      { returnDocument: "after" },
    );
    if (!user)
      return res
        .status(400)
        .json({
          message: "This password reset link is invalid or has expired.",
        });
    return res.json({ status: CUSTOM_RESPONSE_STATUS.OK });
  }),
);

router.post(
  "/verify-token",
  auth({ viaBody: true, allowPending: true }),
  asyncWrapper(postVerifyAuthTokenHandler),
);

router.use("/email", require("./email"));
module.exports = router;
