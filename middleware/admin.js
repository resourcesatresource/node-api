const { throwError } = require("../utils/errors");
const { ErrorKind } = require("../constants/errors");
const { getUserRole } = require("../utils/roles");

module.exports = function (level = []) {
  return (req, _, next) => {
    if (!req.user.isAdmin) {
      throwError(ErrorKind.unauthorizedNotAdmin);
    }

    req.user.context = {
      roles: {
        superUser: getUserRole(req.user) === "superUser",
        moderator: req.user.isAdmin,
      },
    };

    const userAssigned = req.user.context.roles;

    level.map((role) => {
      if (!userAssigned[role]) {
        throwError(ErrorKind.unauthorizedNotProperAccess);
      }
    });

    next();
  };
};
