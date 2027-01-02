const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const config = require("config");

const { Customer } = require("./customer");

const userSchema = mongoose.Schema({
  name: {
    type: String,
  },
  verifiedAt: Date,
  retiredEmails: { type: [String], default: undefined, index: true },
  support: { digest: String, address: String, expires: Date, caseId: String },
  sessionVersion: { type: Number, default: 0 },
  superUser: Boolean,
  formerKey: { type: String, unique: true, sparse: true },
  email: {
    type: String,
    sparse: true,
    unique: true,
  },
  username: {
    type: String,
    unique: true,
    sparse: true,
    lowercase: true,
    trim: true,
  },
  password: {
    type: String,
    required: true,
  },
  isAdmin: {
    type: Boolean,
    default: false,
  },
  reset_token: {
    address: String,
    token_hash: { type: String, required: false },
    valid_until: { type: Date, required: false },
    expires_at: {
      type: String,
      required: false,
    },
  },
  requests: [
    {
      requesterId: { type: mongoose.Schema.Types.ObjectId, required: true },
      timestamp: { type: Date, default: Date.now },
    },
  ],
  profileImage: {
    data: {
      type: Buffer,
      required: false,
    },
    contentType: {
      type: String,
      required: false,
    },
  },
  profileHeader: {
    data: {
      type: Buffer,
      required: false,
    },
    contentType: {
      type: String,
      required: false,
    },
  },
});

// adding token generation method
userSchema.methods.generateAuthToken = function (
  options = { expiresIn: "7d" },
) {
  return jwt.sign(
    {
      _id: this._id,
      sessionVersion: this.sessionVersion,
      isAdmin: this.isAdmin,
      name: this.name,
      email: this.email,
    },
    config.get("jwtprivatekey"),
    {
      ...(options?.expiresIn && { expiresIn: options.expiresIn }),
    },
  );
};

// Only initialize a customer when a user is first created. Subsequent saves
// (for example profile edits) must not create additional customer records.
userSchema.pre("save", function () {
  this.$locals.createCustomer = this.isNew;
});
userSchema.post("save", async function (doc) {
  if (!doc.$locals.createCustomer) return;
  try {
    await Customer.updateOne(
      { userId: doc._id },
      { $setOnInsert: { userId: doc._id, name: doc.name } },
      { upsert: true, session: doc.$session() },
    );
  } catch (error) {
    if (
      doc.$session() ||
      error.code !== 11000 ||
      !(await Customer.exists({ userId: doc._id }))
    ) {
      throw error;
    }
  }
});

const User = new mongoose.model("user", userSchema);

const getByEmail = (email) => {
  return User.findOne({ email });
};

const getById = (_id) => {
  return User.findOne({ _id });
};

const getByUsername = (username) => {
  return User.findOne({ username });
};

const update = (email, params, options) => {
  return User.findOneAndUpdate({ email }, params, {
    returnDocument: "after",
    ...options,
  });
};

module.exports = { User, getByEmail, getById, getByUsername, update };
