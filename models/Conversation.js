const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  participants: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  }],
  conversationKey: { type: String, unique: true, required: true },
  lastMessage: { type: String, default: "" },
  lastMessageAt: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model("Conversation", schema);
