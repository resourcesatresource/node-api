const Joi = require("joi");

const patchCustomerProfileSchema = Joi.object({
  bio: Joi.string().max(500).allow("").required(),
});

const patchConnectionSchema = Joi.object({
  name: Joi.string().trim().min(5).max(50).required(),
  description: Joi.string().optional(),
  url: Joi.string().uri({ scheme: ["http", "https"] }).required(),
  iconName: Joi.string().optional(),
});

const patchEditConnectionSchema = Joi.object({
  name: Joi.string().trim().min(5).max(50).optional(),
  description: Joi.string().allow("").optional(),
  url: Joi.string().uri({ scheme: ["http", "https"] }).optional(),
  iconName: Joi.string().allow("").optional(),
}).min(1);

module.exports = { patchConnectionSchema, patchEditConnectionSchema, patchCustomerProfileSchema };
