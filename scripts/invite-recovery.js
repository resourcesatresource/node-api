require("dotenv").config();
const mongoose = require("mongoose");
const crypto = require("crypto");
const Joi = require("joi");
const { connect } = require("./migrate-email");
const { User } = require("../models/user");
const { key, normalize } = require("../services/verification");
const mail = require("../services/nodemailer");

async function invite(id, email, caseId) {
  if (
    !/^[a-f0-9]{24}$/i.test(id) ||
    !caseId ||
    Joi.string().email().required().validate(email).error
  )
    throw Error("Expected user ID, approved email and support case ID");
  const address = normalize(email);
  const ticket = crypto.randomBytes(32).toString("hex");
  const digest = key("support", ticket);
  const expires = new Date(Date.now() + 3600000);
  const result = await User.updateOne(
    { _id: id, verifiedAt: null },
    { $set: { support: { address, caseId, digest, expires } } },
  );
  if (!result.matchedCount) throw Error("Account missing or already verified");
  try {
    await mail.sendEmail(
      address,
      "Account recovery invitation",
      "Open the account recovery options in the app and select Use a support invitation. Enter this invitation within an hour, then verify your email. Never share it.\n\n" +
        ticket,
    );
  } catch (e) {
    await User.updateOne(
      { _id: id, "support.digest": digest },
      { $unset: { support: 1 } },
    );
    throw e;
  }
}
if (require.main === module) {
  mail.init();
  connect()
    .then(() => invite(...process.argv.slice(2)))
    .then(() => console.log("Invitation sent"))
    .catch(() => {
      console.error(
        "Cannot send invitation. Check the account, approved address and case ID.",
      );
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}
module.exports = { invite };
