const jwt = require("jsonwebtoken");
const config = require("config");

const { getById } = require("../models/user");
const { ErrorKind, getErrorDetails } = require("../constants/errors");

function auth(configs = { viaBody: false }) {
  return async (req, res, next) => {
    let token;

    if (configs?.viaBody) {
      ({ token } = req.body);
    } else {
      token = req.header("x-auth-token");
    }

    // 1. If the token doesn't exists, the user is unauthorized to access the resources.
    if (!token) {
      return res
        .status(getErrorDetails(ErrorKind.unauthorized).code)
        .json({
          message: getErrorDetails(ErrorKind.unauthorized).message,
          error: "An authentication token is required to access this resource.",
        })
        .end();
    }

    const { message } = getErrorDetails(ErrorKind.invalidCredentials);
    const code = 401;

    try {
      const decoded = jwt.verify(token, config.get("jwtprivatekey"));
      const user =
        typeof decoded._id === "string" && (await getById(decoded._id));

      // 2. If the token is provided is old and the user no longer exists.
      if (
        !user ||
        (decoded.sessionVersion ?? 0) !== (user.sessionVersion ?? 0)
      ) {
        return res
          .status(code)
          .json({
            message,
            error: "Session is no longer valid.",
          })
          .end();
      }

      if (
        !user.verifiedAt &&
        !configs.allowPending &&
        process.env.EMAIL_COMPAT !== "true"
      ) {
        return res
          .status(403)
          .json({
            message: "Verify your email to continue.",
            id: "verificationRequired",
          });
      }
      req.user = user;
      next();
    } catch (error) {
      // 3. If the token is provided has invalid signature.
      return res
        .status(code)
        .json({
          message,
          error: "Invalid session.",
        })
        .end();
    }
  };
}

module.exports = auth;
