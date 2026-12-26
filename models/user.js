const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  googleId: {
    type: String,
    required: true,
    unique: true,
    immutable: true,
  },

  name: {
    type: String,
    trim: true,
  },

  email: {
    type: String,
    required: true,
    unique: true,
    trim: true,
  },

  admin: {
    type: Boolean,
    default: false,
    required: true,
  },
});

const User = mongoose.model("User", userSchema);

module.exports = User;