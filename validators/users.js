const Joi = require("joi");
const { TRIM_REGEX } = require("../constants");

const postUserAuthenticationSchema = Joi.object({
  email: Joi.string().email().trim().required(),
  password: Joi.string().trim().required(),
});

const postAdminRequestSchema = Joi.object({
  email: Joi.string().email().trim().required(),
});

const postUserSchema = Joi.object({
  challengeId: Joi.string().hex().length(48),
  code: Joi.string().pattern(/^\d{6}$/),
  reclaim: Joi.boolean().strict(),
  name: Joi.string().trim().required(),
  email: Joi.string().email().trim().required(),
  password: Joi.string().trim().min(8).required(),
});

const patchUserProfileSchema = Joi.object({
  name: Joi.string().regex(TRIM_REGEX).optional(),
  username: Joi.string().regex(TRIM_REGEX).optional(),
  profileImage: Joi.string().allow("", null).optional(),
  profileHeader: Joi.string().allow("", null).optional(),
});

const postUserPasswordResetRequestSchema = Joi.object({
  email: Joi.string().email().trim().required(),
  client: Joi.string().valid("genre", "connectwm").optional(),
});

const postUserResetPasswordSchema = Joi.object({
  validationToken: Joi.string().trim().required(),
  newPassword: Joi.string().trim().min(8).required(),
});

module.exports = {
  postAdminRequestSchema,
  postUserAuthenticationSchema,
  postUserSchema,
  patchUserProfileSchema,
  postUserPasswordResetRequestSchema,
  postUserResetPasswordSchema,
};
