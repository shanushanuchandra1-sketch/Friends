const mongoose = require("mongoose");

const reactionSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  emoji: {
    type: String,
    required: true
  }
}, { _id: false });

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
    required: false,
    default: "",
    maxlength: 4000,
    trim: true
  },
  attachments: {
    type: [{
      fileId: { type: mongoose.Schema.Types.ObjectId, required: true },
      name: { type: String, required: true },
      mimeType: { type: String, required: true },
      size: { type: Number, required: true }
    }],
    default: []
  },
  replyTo: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Message",
    default: null
  },
  editedAt: {
    type: Date,
    default: null
  },
  deletedAt: {
    type: Date,
    default: null
  },
  reactions: {
    type: [reactionSchema],
    default: []
  }
}, { timestamps: true });

module.exports = mongoose.model("Message", schema);
