const express = require("express");
const mongoose = require("mongoose");
const User = require("../models/User");
const FriendRequest = require("../models/FriendRequest");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const auth = require("../middleware/auth");

const router = express.Router();
router.use(auth);

const id = value => String(value);

async function areFriends(a, b) {
  return !!await FriendRequest.findOne({
    status: "accepted",
    $or: [
      { sender: a, receiver: b },
      { sender: b, receiver: a }
    ]
  });
}

function safeUser(user) {
  return {
    id: id(user._id),
    name: user.name,
    email: user.email
  };
}

// Search registered users
router.get("/users/search", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();

    if (q.length < 2) {
      return res.json({ success: true, users: [] });
    }

    const users = await User.find({
      _id: { $ne: req.userId },
      $or: [
        { name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
        { email: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }
      ]
    }).select("name email").limit(15);

    const result = [];

    for (const user of users) {
      const friendship = await FriendRequest.findOne({
        $or: [
          { sender: req.userId, receiver: user._id },
          { sender: user._id, receiver: req.userId }
        ]
      });

      result.push({
        ...safeUser(user),
        relation: !friendship ? "none" : friendship.status === "accepted"
          ? "friend"
          : id(friendship.sender) === id(req.userId) ? "sent" : "received",
        requestId: friendship ? id(friendship._id) : null
      });
    }

    res.json({ success: true, users: result });
  } catch (error) {
    console.error("User search:", error.message);
    res.status(500).json({ success: false, message: "Search failed" });
  }
});

// Send friend request
router.post("/requests/:userId", async (req, res) => {
  try {
    const target = req.params.userId;

    if (!mongoose.isValidObjectId(target) || id(target) === id(req.userId)) {
      return res.status(400).json({ success: false, message: "Invalid user" });
    }

    if (!await User.exists({ _id: target })) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const existing = await FriendRequest.findOne({
      $or: [
        { sender: req.userId, receiver: target },
        { sender: target, receiver: req.userId }
      ]
    });

    if (existing) {
      return res.status(409).json({
        success: false,
        message: existing.status === "accepted"
          ? "Already friends"
          : "A request already exists"
      });
    }

    await FriendRequest.create({
      sender: req.userId,
      receiver: target
    });

    res.status(201).json({ success: true, message: "Friend request sent" });
  } catch (error) {
    console.error("Friend request:", error.message);
    res.status(500).json({ success: false, message: "Could not send request" });
  }
});

// Incoming friend requests
router.get("/requests", async (req, res) => {
  try {
    const requests = await FriendRequest.find({
      receiver: req.userId,
      status: "pending"
    }).populate("sender", "name email").sort({ createdAt: -1 });

    res.json({
      success: true,
      requests: requests.map(r => ({
        id: id(r._id),
        user: safeUser(r.sender)
      }))
    });
  } catch {
    res.status(500).json({ success: false, message: "Could not load requests" });
  }
});

// Accept request
router.post("/requests/:requestId/accept", async (req, res) => {
  try {
    const request = await FriendRequest.findOne({
      _id: req.params.requestId,
      receiver: req.userId,
      status: "pending"
    });

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "Request not found"
      });
    }

    request.status = "accepted";
    await request.save();

    res.json({ success: true, message: "Friend request accepted" });
  } catch {
    res.status(500).json({ success: false, message: "Could not accept request" });
  }
});

// Friends list
router.get("/friends", async (req, res) => {
  try {
    const links = await FriendRequest.find({
      status: "accepted",
      $or: [
        { sender: req.userId },
        { receiver: req.userId }
      ]
    });

    const ids = links.map(link =>
      id(link.sender) === id(req.userId) ? link.receiver : link.sender
    );

    const users = await User.find({ _id: { $in: ids } }).select("name email");

    res.json({ success: true, friends: users.map(safeUser) });
  } catch {
    res.status(500).json({ success: false, message: "Could not load friends" });
  }
});

// Create or open a private conversation
router.post("/conversations/:friendId", async (req, res) => {
  try {
    const friendId = req.params.friendId;

    if (!mongoose.isValidObjectId(friendId) ||
        id(friendId) === id(req.userId)) {
      return res.status(400).json({ success: false, message: "Invalid friend" });
    }

    if (!await areFriends(req.userId, friendId)) {
      return res.status(403).json({
        success: false,
        message: "You must be friends before starting a private chat"
      });
    }

    const participants = [id(req.userId), id(friendId)].sort();
    const conversationKey = participants.join(":");

    let conversation = await Conversation.findOne({ conversationKey });

    if (!conversation) {
      try {
        conversation = await Conversation.create({
          participants,
          conversationKey
        });
      } catch (error) {
        if (error.code !== 11000) throw error;
        conversation = await Conversation.findOne({ conversationKey });
      }
    }

    res.json({
      success: true,
      conversation: {
        id: id(conversation._id),
        friendId: id(friendId)
      }
    });
  } catch (error) {
    console.error("Conversation:", error.message);
    res.status(500).json({ success: false, message: "Could not open chat" });
  }
});

// Load conversation history
router.get("/conversations/:conversationId/messages", async (req, res) => {
  try {
    const conversation = await Conversation.findOne({
      _id: req.params.conversationId,
      participants: req.userId
    });

    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: "Conversation not found"
      });
    }

    const messages = await Message.find({
      conversation: conversation._id
    }).sort({ createdAt: -1 }).limit(100).populate("sender", "name");

    res.json({
      success: true,
      messages: messages.reverse().map(m => ({
        id: id(m._id),
        senderId: id(m.sender._id),
        senderName: m.sender.name,
        message: m.message,
        createdAt: m.createdAt
      }))
    });
  } catch {
    res.status(500).json({ success: false, message: "Could not load messages" });
  }
});

module.exports = router;
