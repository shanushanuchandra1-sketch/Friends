const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    minlength: 2,
    maxlength: 40
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    index: true
  },
  status: { type: String, enum: ["active", "suspended", "banned"], default: "active" },
  about: { type: String, maxlength: 160, default: "" },
  avatarData: { type: String, default: "" },
  avatarMimeType: { type: String, default: "" },
  profileVisibility: {
    type: String,
    enum: ["public", "friends", "private"],
    default: "public"
  },
  passwordHash: {
    type: String,
    required: true,
    select: false
  }
}, { timestamps: true });

module.exports = mongoose.model("User", userSchema);
