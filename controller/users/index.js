const config = require("config");
const { isEmpty, pick } = require("lodash");

const {
  getByEmail,
  update,
  User,
  getByUsername,
} = require("../../models/user");
const { Customer } = require("../../models/customer");
const { checkIfAlreadyRequested } = require("./helpers");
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
  return userObj;
};

const getUserHandler = async (_, res) => {
  const users = await find(User);
  return res.json((users ?? []).map(serializeUserProfileImage)).end();
};

const getAdminsHandler = async (req, res) => {
  const superUserEmail = config.get("config.project.superuser");

  const { email } = req.user;

  if (email !== superUserEmail) {
    throwError(ErrorKind.unauthorizedNotSuperAdmin);
  }

  const admins = await find(User, { isAdmin: true });

  const response = (admins ?? [])
    .filter(({ email }) => email !== superUserEmail)
    .map(serializeUserProfileImage);

  return res.json(response);
};

const postUserHandler = async (req, res) => {
  validateInputFields(postUserSchema, req.body);

  const { name, email, password: _password } = req.body;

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

  const { email } = req.user;

  const user = await find(User, { email });

  const { password: storedHashedPassword } = user[0];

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

  const updatedUser = await update(email, { password: newHashedPassword });

  if (isEmpty(updatedUser)) {
    throwError(ErrorKind.unableToUpdateData);
  }

  return res.json({ status: CUSTOM_RESPONSE_STATUS.OK }).end();
};

const postAdminRequestHandler = async (req, res) => {
  const recipient = config.get("config.project.superuser");

  const { email: requesterEmailId } = req.user;

  const requester = await getByEmail(requesterEmailId);

  if (requester?.isAdmin) {
    throwError("userAlreadyAdmin");
  }

  const superUser = await getByEmail(recipient);

  const requested = checkIfAlreadyRequested(
    superUser?.requests ?? [],
    requesterEmailId,
  );

  if (requested) {
    throwError("userAlreadyRequestedForAdmin");
  }

  const response = await update(recipient, {
    $addToSet: { requests: { requesterEmailId: requesterEmailId } },
  });

  if (!response) {
    throwError("unableToCompleteRequest");
  }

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
  const { id: requesterEmailId } = req.params;
  const { email: adminId } = req.user;

  const adminData = await getByEmail(adminId);

  const requested = checkIfAlreadyRequested(
    adminData?.requests ?? [],
    requesterEmailId,
  );

  if (!requested) {
    throwError("userNotInRequestersList");
  }

  await Promise.all([
    update(requesterEmailId, { isAdmin: true }),
    update(adminId, {
      $pull: { requests: { requesterEmailId: requesterEmailId } },
    }),
  ]);

  return res.end();
};

const getAdminRequestsHandler = async (req, res) => {
  const { email } = req.user;

  const user = await getByEmail(email);

  return res.json(user?.requests ?? []);
};

const postAdminRevokeHandler = async (req, res) => {
  const { id: email } = req.params;

  const user = await getByEmail(email);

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

  const user = await getByEmail(email);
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
