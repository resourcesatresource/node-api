const {
  endpoint,
  signup,
  normalize,
  key,
  invalidate,
} = require("../../services/verification");
const { isEmpty, pick } = require("lodash");

const {
  getByEmail,
  getById,
  User,
  getByUsername,
} = require("../../models/user");
const { Customer } = require("../../models/customer");

const { validateInputFields } = require("../../validators");
const { compareHash, generateHash } = require("../../services/bcrypt");
const { throwError } = require("../../utils/errors");
const { create, find } = require("../../helpers/tables");
const {
  postUserSchema,
  patchUserProfileSchema,
} = require("../../validators/users");
const { ErrorKind } = require("../../constants/errors");
const { CUSTOM_RESPONSE_STATUS } = require("../../constants");
const {
  parseProfileImageInput,
  serializeProfileImage,
} = require("../../utils/profileImage");

const serializeUserProfileImage = (user) => {
  const userObj =
    typeof user.toObject === "function" ? user.toObject() : { ...user };
  userObj.profileImage = serializeProfileImage(userObj.profileImage);
  return pick(userObj, [
    "_id",
    "name",
    "username",
    "email",
    "isAdmin",
    "profileImage",
  ]);
};

const getUserHandler = async (_, res) => {
  const users = await find(User);
  return res.json((users ?? []).map(serializeUserProfileImage)).end();
};

const getAdminsHandler = async (req, res) => {
  const admins = await find(User, { isAdmin: true });
  return res.json(
    admins.filter((u) => !u.superUser).map(serializeUserProfileImage),
  );
};

const postUserHandler = async (req, res) => {
  validateInputFields(postUserSchema, req.body);

  if (process.env.EMAIL_COMPAT !== "true" || req.body.challengeId)
    return endpoint(signup)(req, res);
  const { name, password: _password } = req.body;
  const email = normalize(req.body.email);

  let user = await find(User, { email });

  if (!isEmpty(user)) {
    throwError("userAlreadyExists");
  }

  const password = await generateHash(_password);

  user = await create(User, { name, email, password });

  if (!user) {
    throwError();
  }

  const secureToken = user.generateAuthToken();

  return res
    .json({
      ...pick(user, ["_id", "name", "email", "isAdmin"]),
      token: secureToken,
    })
    .end();
};

const postResetPasswordHandler = async (req, res) => {
  const { old: currentPassword, new: newPassword } = req.body;

  if (
    typeof currentPassword !== "string" ||
    typeof newPassword !== "string" ||
    newPassword.trim().length < 8
  )
    return res.status(400).json({ message: "Check your passwords." });
  const storedHashedPassword = req.user.password;

  const currentPasswordConfirmation = await compareHash(
    currentPassword,
    storedHashedPassword,
  );

  if (!currentPasswordConfirmation) {
    throwError(
      ErrorKind.invalidCurrentPassword,
      ErrorKind.invalidCurrentPassword,
    );
  }

  const newHashedPassword = await generateHash(newPassword);

  const isSame = await compareHash(newPassword, storedHashedPassword);

  if (isSame) {
    throwError(
      ErrorKind.newPasswordMustNotBeSame,
      ErrorKind.newPasswordMustNotBeSame,
    );
  }

  const updatedUser = await User.findOneAndUpdate(
    {
      _id: req.user._id,
      password: storedHashedPassword,
      sessionVersion: req.user.sessionVersion,
    },
    { ...invalidate, $set: { password: newHashedPassword } },
  );

  if (isEmpty(updatedUser)) {
    throwError(ErrorKind.unableToUpdateData);
  }

  return res.json({ status: CUSTOM_RESPONSE_STATUS.OK }).end();
};

const postAdminRequestHandler = async (req, res) => {
  if (req.user.isAdmin) throwError("userAlreadyAdmin");
  const result = await User.updateOne(
    {
      superUser: true,
      isAdmin: true,
      "requests.requesterId": { $ne: req.user._id },
    },
    { $push: { requests: { requesterId: req.user._id } } },
  );
  if (!result.modifiedCount) throwError("userAlreadyRequestedForAdmin");
  return res.end();
};

const getAdminStatusHandler = async (req, res) => {
  const email = req.params.id;

  const response = await getByEmail(email);

  if (!response) {
    throwError("userWithEmailNotExists");
  }

  return res
    .json({
      isAdmin: response?.isAdmin || false,
    })
    .end();
};

// Old clients send an email. Resolve it only during the compatibility
// window, and never let a stale admin screen act on a replacement owner.
async function adminTarget(value) {
  if (/^[a-f0-9]{24}$/i.test(value)) return { _id: value };
  if (process.env.EMAIL_COMPAT !== "true" || !value.includes("@")) return null;
  const email = normalize(value);
  const user = await getByEmail(email);
  if (!user || (await User.exists({ retiredEmails: key("retired", email) })))
    return null;
  return { _id: user._id, email };
}

const postAdminHandler = async (req, res) => {
  const target = await adminTarget(req.params.id);
  if (
    !target ||
    !req.user.requests.some((r) => String(r.requesterId) === String(target._id))
  )
    return res
      .status(409)
      .json({ message: "Pending request changed. Refresh the list." });
  const grant = await User.updateOne(
    {
      ...target,
      ...(process.env.EMAIL_COMPAT === "true"
        ? {}
        : { verifiedAt: { $type: "date" } }),
    },
    { $set: { isAdmin: true } },
  );
  if (!grant.matchedCount)
    return res
      .status(409)
      .json({ message: "Account unavailable. Refresh the list." });
  await User.updateOne(
    { _id: req.user._id },
    { $pull: { requests: { requesterId: target._id } } },
  );
  return res.end();
};
const getAdminRequestsHandler = async (req, res) => {
  const rows = await User.find({
    _id: { $in: req.user.requests.map((r) => r.requesterId) },
    ...(process.env.EMAIL_COMPAT === "true"
      ? {}
      : { verifiedAt: { $type: "date" } }),
  });
  return res.json(
    rows.map((u) => ({
      _id: u._id,
      requesterEmailId: u.email,
      timestamp: req.user.requests.find(
        (r) => String(r.requesterId) === String(u._id),
      ).timestamp,
    })),
  );
};
const postAdminRevokeHandler = async (req, res) => {
  const target = await adminTarget(req.params.id);
  if (!target)
    return res
      .status(409)
      .json({ message: "Account changed. Refresh the list." });
  const result = await User.updateOne(
    { ...target, isAdmin: true, superUser: { $ne: true } },
    { $set: { isAdmin: false } },
  );
  if (!result.matchedCount)
    return res
      .status(409)
      .json({ message: "Administrator unavailable. Refresh the list." });
  return res.json({ status: CUSTOM_RESPONSE_STATUS.OK }).end();
};

const patchUserProfileHandler = async (req, res) => {
  validateInputFields(patchUserProfileSchema, req.body);

  const { name, username, profileImage, profileHeader } = req.body;
  const { email } = req.user;

  if (username) {
    const isUsernameExists = await getByUsername(username);

    if (isUsernameExists && isUsernameExists.email !== email) {
      throwError(ErrorKind.usernameAlreadyTaken);
    }
  }

  let parsedProfileImage;
  let parsedProfileHeader;
  try {
    if (profileImage) {
      parsedProfileImage = parseProfileImageInput(profileImage, {
        validate: true,
        fieldLabel: "Profile image",
      });
    }
    if (profileHeader) {
      parsedProfileHeader = parseProfileImageInput(profileHeader, {
        validate: true,
        fieldLabel: "Profile header image",
      });
    }
  } catch (error) {
    return res
      .status(error.statusCode || 400)
      .json({ message: error.message })
      .end();
  }

  const user = await getById(req.user._id);
  let nameUpdated = false;

  if (name && name !== user.name) {
    user.name = name;
    nameUpdated = true;
  }

  if (username && username !== user.username) {
    user.username = username;
  }

  if (profileImage === null || profileImage === "") {
    user.profileImage = undefined;
  } else if (parsedProfileImage) {
    user.profileImage = parsedProfileImage;
  }

  if (profileHeader === null || profileHeader === "") {
    user.profileHeader = undefined;
  } else if (parsedProfileHeader) {
    user.profileHeader = parsedProfileHeader;
  }

  await user.save();

  if (nameUpdated) {
    await Customer.updateOne(
      { userId: user._id },
      { $set: { name: user.name, updatedAt: new Date() } },
    );
  }

  return res.json({ status: CUSTOM_RESPONSE_STATUS.OK }).end();
};

module.exports = {
  getUserHandler,
  postUserHandler,
  patchUserProfileHandler,
  postResetPasswordHandler,
  getAdminsHandler,
  postAdminHandler,
  getAdminRequestsHandler,
  postAdminRequestHandler,
  getAdminStatusHandler,
  postAdminRevokeHandler,
};
