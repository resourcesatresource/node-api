const {
  endpoint,
  signup,
  normalize,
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

const postAdminHandler = async (req, res) => {
  const id = req.params.id;
  if (!req.user.requests.some((r) => String(r.requesterId) === id))
    throwError("userNotInRequestersList");
  const grant = await User.updateOne(
    { _id: id, verifiedAt: { $type: "date" } },
    { $set: { isAdmin: true } },
  );
  if (!grant.matchedCount) throwError("userWithEmailNotExists");
  await User.updateOne(
    { _id: req.user._id },
    { $pull: { requests: { requesterId: id } } },
  );
  return res.end();
};
const getAdminRequestsHandler = async (req, res) => {
  const rows = await User.find({
    _id: { $in: req.user.requests.map((r) => r.requesterId) },
    verifiedAt: { $type: "date" },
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
  const user = await getById(req.params.id);
  if (user?.superUser) throwError(ErrorKind.unauthorizedNotSuperAdmin);
  if (!user) {
    throwError(ErrorKind.userWithEmailNotExists);
  }

  if (!user.isAdmin) {
    throwError(ErrorKind.userNotAdmin);
  }

  user.isAdmin = false;
  await user.save();

  return res.json({ status: CUSTOM_RESPONSE_STATUS.OK }).end();
};

const patchUserProfileHandler = async (req, res) => {
  validateInputFields(patchUserProfileSchema, req.body);

  const { name, username, profileImage } = req.body;
  const { email } = req.user;

  if (username) {
    const isUsernameExists = await getByUsername(username);

    if (isUsernameExists && isUsernameExists.email !== email) {
      throwError(ErrorKind.usernameAlreadyTaken);
    }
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
  } else if (profileImage) {
    user.profileImage = parseProfileImageInput(profileImage);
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
