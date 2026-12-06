const mongoose = require("mongoose");

const { throwError } = require("../utils/errors");
const { ErrorKind } = require("../constants/errors");

const validateInputFields = (schema, input) => {
  try {
    const { error } = schema.validate(input);

    if (error) {
      throw Error(error?.details?.[0]?.message);
    }
  } catch (error) {
    throwError(ErrorKind.badRequest, error.message);
  }
};

const OBJECT_ID_HEX_REGEX = /^[a-f\d]{24}$/i;

const validateObjectId = (id, shouldThrowError = true) => {
  // Require a 24-hex ObjectId so 12-byte usernames (e.g. "bhagwat_tech") are not treated as IDs.
  const normalizedId =
    typeof id === "string"
      ? id
      : id instanceof mongoose.Types.ObjectId
        ? id.toString()
        : "";
  const isValid =
    OBJECT_ID_HEX_REGEX.test(normalizedId) &&
    mongoose.Types.ObjectId.isValid(normalizedId);

  if (!isValid && shouldThrowError) {
    throwError(ErrorKind.noRecordsFound);
  }

  return isValid;
};

module.exports = { validateInputFields, validateObjectId };
