const { CUSTOM_RESPONSE_STATUS } = require("../../constants");
const { serializeProfileImage } = require("../../utils/profileImage");
const { getUserRole } = require("../../utils/roles");

const postVerifyAuthTokenHandler = async (req, res) => {
  const { _id, name, email, isAdmin, username, profileImage } = req.user;
  const profileImageSrc = serializeProfileImage(profileImage);

  return res.json({
    status: CUSTOM_RESPONSE_STATUS.OK,
    verificationRequired: !req.user.verifiedAt,
    user: {
      _id,
      name,
      email,
      isAdmin,
      role: getUserRole(req.user),
      username,
      profileImage: profileImageSrc,
    },
  });
};

module.exports = { postVerifyAuthTokenHandler };
