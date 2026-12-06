const config = require("config");

/**
 * `isResetTokenExpired` function checks if the reset token is expired or not.
 *
 * @param {Date} t Time at which the token will expire.
 * @returns {Boolean}
 */
const isResetTokenExpired = (t) => {
  const currentDateTime = new Date();
  const tokenExpiryDateTime = new Date(t);

  return tokenExpiryDateTime < currentDateTime;
};

const RESET_CLIENT_TEMPLATES = {
  genre: {
    configKey: "frontendUrl",
    subject: "[Movies Genres]: Password Reset Request",
    appName: "Movies Genres",
    signOff: "Team ASAP - Movies Genres",
  },
  connectwm: {
    configKey: "connectwmUrl",
    subject: "[Connect With Me]: Password Reset Request",
    appName: "Connect With Me",
    signOff: "Team Connect With Me",
  },
};

/**
 * Builds the subject and plain-text body for a password reset email based on
 * the requesting client application.
 *
 * @param {string} resetToken
 * @param {"genre" | "connectwm"} [client="genre"]
 * @returns {{ subject: string, text: string }}
 */
const getResetEmailContent = (resetToken, client = "genre") => {
  const template =
    RESET_CLIENT_TEMPLATES[client] || RESET_CLIENT_TEMPLATES.genre;
  const baseUrl = config.get(template.configKey).replace(/\/+$/, "");

  return {
    subject: template.subject,
    text: `Click this link to reset your password for "${template.appName}" -\n${baseUrl}/reset-password?token=${resetToken}\nThis link is only valid for 1 hour from now.\n\n${template.signOff}`,
  };
};

module.exports = { isResetTokenExpired, getResetEmailContent };
