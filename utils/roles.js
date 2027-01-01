function getUserRole(user) {
  if (!user.isAdmin) return "user";
  return user.superUser ? "superUser" : "admin";
}
module.exports = { getUserRole };
