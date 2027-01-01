const router = require("express").Router();
const Joi = require("joi");
const { auth } = require("../middleware");
const { endpoint, request, confirm } = require("../services/verification");

const secret = Joi.string().max(1024);
const email = Joi.string().trim().email().required();
const requiredFor = (purpose, schema) =>
  Joi.when("purpose", {
    is: purpose,
    then: schema.required(),
    otherwise: Joi.forbidden(),
  });
const ticket = requiredFor("support", Joi.string().hex().length(64));
const start = Joi.object({
  purpose: Joi.string()
    .valid("signup", "account", "recover", "support")
    .required(),
  email,
  formerEmail: requiredFor("recover", email),
  invitation: ticket,
  password: Joi.when("purpose", {
    is: "recover",
    then: secret.required(),
    otherwise: secret.optional(),
  }),
});
const finish = Joi.object({
  purpose: Joi.string().valid("account", "recover", "support").required(),
  challengeId: Joi.string().hex().length(48).required(),
  code: Joi.string()
    .pattern(/^\d{6}$/)
    .required(),
  invitation: ticket,
  reclaim: Joi.when("purpose", {
    is: "account",
    then: Joi.boolean(),
    otherwise: Joi.forbidden(),
  }),
  newPassword: requiredFor("support", secret.trim().min(8)),
});
function validate(schema) {
  return (req, res, next) => {
    const { error, value } = schema
      .required()
      .validate(req.body, { convert: false });
    if (error)
      return res
        .status(400)
        .json({ message: "Check your email and required fields." });
    req.body = value;
    if (value.purpose === "account")
      return auth({ allowPending: true })(req, res, next);
    next();
  };
}
router.post("/request", validate(start), endpoint(request));
router.post("/confirm", validate(finish), endpoint(confirm));
module.exports = router;
