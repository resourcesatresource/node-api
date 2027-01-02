const mongoose = require("mongoose");

const customerSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Types.ObjectId,
    ref: "user",
    required: true,
  },
  name: {
    type: String,
    required: true,
  },
  bio: {
    type: String,
    default: "",
    maxlength: 500,
  },
  phone: {
    type: String,
    required: false,
  },
  isGold: {
    type: Boolean,
    required: false,
    default: false,
  },
  connections: [
    {
      name: {
        type: String,
        required: true,
      },
      description: {
        type: String,
        required: true,
        default: "",
      },
      url: {
        type: String,
        required: true,
      },
      iconName: {
        type: String,
        required: false,
        default: "",
      },
      createdAt: {
        type: Date,
        default: Date.now,
      },
      updatedAt: {
        type: Date,
        default: Date.now,
      },
    },
  ],
}, { timestamps: true });

const Customer = new mongoose.model("customer", customerSchema);

module.exports = { Customer };
