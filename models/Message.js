const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Conversation",
    required: true,
    index: true
  },
  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  message: {
    type: String,
    required: true,
    maxlength: 4000,
    trim: true
  }
}, { timestamps: true });

module.exports = mongoose.model("Message", schema);
