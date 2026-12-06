const config = require("config");

// Match the administrator middleware: the configured account must also be an admin.
function getUserRole(user) {
  if (!user.isAdmin) return "user";
  return user.email === config.get("config.project.superuser") ? "superUser" : "admin";
}

module.exports = { getUserRole };
