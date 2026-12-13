const express = require("express");
const multer = require("multer");
const { GridFSBucket } = require("mongoose");
const mongoose = require("mongoose");
const User = require("../models/User");
const FriendRequest = require("../models/FriendRequest");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const auth = require("../middleware/auth");

const router = express.Router();

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024,
    files: 8
  },
  fileFilter: (req, file, cb) => {
    const allowed =
      /^(image\/(jpeg|png|gif|webp)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|wav|ogg|webm)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|zip)|text\/plain)$/i;

    if (allowed.test(file.mimetype)) return cb(null, true);
    cb(new Error("This file type is not allowed"));
  }
});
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
    email: user.email,
    about: user.about || "",
    avatarUrl: user.avatarData
      ? `data:${user.avatarMimeType || "image/jpeg"};base64,${user.avatarData}`
      : "",
    profileVisibility: user.profileVisibility || "public"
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
    }).select("name email about avatarData avatarMimeType profileVisibility").limit(15);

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
    }).populate("sender", "name email about avatarData avatarMimeType profileVisibility").sort({ createdAt: -1 });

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

    const users = await User.find({ _id: { $in: ids } }).select("name email about avatarData avatarMimeType profileVisibility");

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
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .populate("sender", "name about avatarData avatarMimeType profileVisibility")
      .populate({
        path: "replyTo",
        populate: { path: "sender", select: "name" }
      });

    res.json({
      success: true,
      messages: messages.reverse().map(m => ({
        id: id(m._id),
        senderId: m.sender ? id(m.sender._id) : "",
        senderName: m.sender?.name || "Unknown",
        senderAvatarUrl: m.sender?.avatarData
          ? `data:${m.sender.avatarMimeType || "image/jpeg"};base64,${m.sender.avatarData}`
          : "",
        message: m.message,
        createdAt: m.createdAt,
        edited: !!m.editedAt,
        deleted: !!m.deletedAt,
        replyTo: m.replyTo ? {
          id: id(m.replyTo._id),
          senderName: m.replyTo.sender?.name || "Unknown",
          message: m.replyTo.message
        } : null,
        reactions: (m.reactions || []).map(r => ({
          userId: id(r.user),
          emoji: r.emoji
        })),
        attachments: (m.attachments || []).map(a => ({
          fileId: id(a.fileId),
          name: a.name,
          mimeType: a.mimeType,
          size: a.size,
          url: `/api/social/media/${id(a.fileId)}`
        }))
      }))
    });
  } catch (error) {
    console.error("History error:", error.message);
    res.status(500).json({
      success: false,
      message: "Could not load messages"
    });
  }
});

// ================= GROUP CHAT ROUTES =================

// List groups where the current user is a member
router.get("/groups", async (req, res) => {
  try {
    const groups = await Conversation.find({
      type: "group",
      participants: req.userId
    })
      .populate("participants", "name email about avatarData avatarMimeType profileVisibility")
      .populate("createdBy", "name email about avatarData avatarMimeType profileVisibility")
      .sort({ lastMessageAt: -1 });

    res.json({
      success: true,
      groups: groups.map(group => ({
        id: id(group._id),
        name: group.name,
        createdBy: group.createdBy ? safeUser(group.createdBy) : null,
        isAdmin: group.admins.some(a => id(a) === id(req.userId)),
        members: group.participants.map(safeUser),
        lastMessage: group.lastMessage,
        lastMessageAt: group.lastMessageAt
      }))
    });
  } catch (error) {
    console.error("Group list:", error.message);
    res.status(500).json({ success: false, message: "Could not load groups" });
  }
});

// Create a group using existing friends' email addresses
router.post("/groups", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const emails = Array.isArray(req.body.memberEmails)
      ? req.body.memberEmails
      : [];

    if (name.length < 2 || name.length > 50) {
      return res.status(400).json({
        success: false,
        message: "Group name must be 2 to 50 characters"
      });
    }

    if (emails.length > 49) {
      return res.status(400).json({
        success: false,
        message: "Maximum 50 members are allowed"
      });
    }

    const uniqueEmails = [...new Set(
      emails.map(e => String(e).trim().toLowerCase()).filter(Boolean)
    )];

    const users = uniqueEmails.length
      ? await User.find({ email: { $in: uniqueEmails } }).select("name email about avatarData avatarMimeType profileVisibility")
      : [];

    if (users.length !== uniqueEmails.length) {
      return res.status(400).json({
        success: false,
        message: "One or more member emails were not found"
      });
    }

    for (const user of users) {
      if (!await areFriends(req.userId, user._id)) {
        return res.status(403).json({
          success: false,
          message: `${user.email} is not your friend`
        });
      }
    }

    const participants = [
      id(req.userId),
      ...users.map(user => id(user._id))
    ];

    const group = await Conversation.create({
      type: "group",
      name,
      createdBy: req.userId,
      admins: [req.userId],
      participants,
      conversationKey: `group:${new mongoose.Types.ObjectId()}`
    });

    res.status(201).json({
      success: true,
      message: "Group created successfully",
      group: {
        id: id(group._id),
        name: group.name
      }
    });
  } catch (error) {
    console.error("Create group:", error.message);
    res.status(500).json({ success: false, message: "Could not create group" });
  }
});

// Add a friend to a group (group admin only)
router.post("/groups/:groupId/members", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();

    if (!mongoose.isValidObjectId(req.params.groupId) || !email) {
      return res.status(400).json({ success: false, message: "Invalid group or email" });
    }

    const group = await Conversation.findOne({
      _id: req.params.groupId,
      type: "group",
      participants: req.userId,
      admins: req.userId
    });

    if (!group) {
      return res.status(404).json({
        success: false,
        message: "Group not found or admin access denied"
      });
    }

    const user = await User.findOne({ email }).select("name email about avatarData avatarMimeType profileVisibility");

    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    if (!await areFriends(req.userId, user._id)) {
      return res.status(403).json({
        success: false,
        message: "You can only add your friends"
      });
    }

    if (group.participants.some(member => id(member) === id(user._id))) {
      return res.status(409).json({ success: false, message: "Already a group member" });
    }

    if (group.participants.length >= 50) {
      return res.status(400).json({ success: false, message: "Group is full (50 members)" });
    }

    group.participants.push(user._id);
    await group.save();

    res.json({ success: true, message: `${user.name} added to group` });
  } catch (error) {
    console.error("Add group member:", error.message);
    res.status(500).json({ success: false, message: "Could not add member" });
  }
});

// Remove a member (group admin only; creator cannot be removed)
router.delete("/groups/:groupId/members/:userId", async (req, res) => {
  try {
    const { groupId, userId } = req.params;

    if (!mongoose.isValidObjectId(groupId) || !mongoose.isValidObjectId(userId)) {
      return res.status(400).json({ success: false, message: "Invalid ID" });
    }

    const group = await Conversation.findOne({
      _id: groupId,
      type: "group",
      participants: req.userId,
      admins: req.userId
    });

    if (!group) {
      return res.status(404).json({
        success: false,
        message: "Group not found or admin access denied"
      });
    }

    if (id(group.createdBy) === id(userId)) {
      return res.status(400).json({
        success: false,
        message: "Group creator cannot be removed"
      });
    }

    if (!group.participants.some(member => id(member) === id(userId))) {
      return res.status(404).json({ success: false, message: "Member not found" });
    }

    group.participants = group.participants.filter(member => id(member) !== id(userId));
    group.admins = group.admins.filter(admin => id(admin) !== id(userId));
    await group.save();

    res.json({ success: true, message: "Member removed from group" });
  } catch (error) {
    console.error("Remove group member:", error.message);
    res.status(500).json({ success: false, message: "Could not remove member" });
  }
});

// Leave a group (creator must transfer ownership in a future update)
router.post("/groups/:groupId/leave", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.groupId)) {
      return res.status(400).json({ success: false, message: "Invalid group" });
    }

    const group = await Conversation.findOne({
      _id: req.params.groupId,
      type: "group",
      participants: req.userId
    });

    if (!group) {
      return res.status(404).json({ success: false, message: "Group not found" });
    }

    if (id(group.createdBy) === id(req.userId)) {
      return res.status(400).json({
        success: false,
        message: "Group creator cannot leave yet. Ownership transfer is required."
      });
    }

    group.participants = group.participants.filter(member => id(member) !== id(req.userId));
    group.admins = group.admins.filter(admin => id(admin) !== id(req.userId));
    await group.save();

    res.json({ success: true, message: "You left the group" });
  } catch (error) {
    console.error("Leave group:", error.message);
    res.status(500).json({ success: false, message: "Could not leave group" });
  }
});



// ================= MESSAGE MANAGEMENT =================

const allowedReactions = ["❤️", "😂", "😮", "😢", "👍", "👎", "🔥", "🙏"];

// Edit a message: only its sender can edit it
router.patch("/messages/:messageId", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.messageId)) {
      return res.status(400).json({ success: false, message: "Invalid message" });
    }

    const message = await Message.findById(req.params.messageId);
    if (!message) {
      return res.status(404).json({ success: false, message: "Message not found" });
    }

    if (String(message.sender) !== String(req.userId)) {
      return res.status(403).json({ success: false, message: "You can only edit your own messages" });
    }

    if (message.deletedAt) {
      return res.status(400).json({ success: false, message: "Deleted messages cannot be edited" });
    }

    const text = String(req.body.message || "").trim();
    if (!text || text.length > 4000) {
      return res.status(400).json({ success: false, message: "Message must be between 1 and 4000 characters" });
    }

    const conversation = await Conversation.findOne({
      _id: message.conversation,
      participants: req.userId
    });

    if (!conversation) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    message.message = text;
    message.editedAt = new Date();
    await message.save();

    const payload = {
      id: String(message._id),
      conversationId: String(message.conversation),
      message: message.message,
      edited: true,
      deleted: false
    };

    req.app.get("io")?.to(`conversation:${message.conversation}`).emit("message-updated", payload);

    res.json({ success: true, message: payload });
  } catch (error) {
    console.error("Edit message error:", error.message);
    res.status(500).json({ success: false, message: "Could not edit message" });
  }
});

// Soft-delete a message: only its sender can delete it
router.delete("/messages/:messageId", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.messageId)) {
      return res.status(400).json({ success: false, message: "Invalid message" });
    }

    const message = await Message.findById(req.params.messageId);
    if (!message) {
      return res.status(404).json({ success: false, message: "Message not found" });
    }

    if (String(message.sender) !== String(req.userId)) {
      return res.status(403).json({ success: false, message: "You can only delete your own messages" });
    }

    const conversation = await Conversation.findOne({
      _id: message.conversation,
      participants: req.userId
    });

    if (!conversation) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    if (!message.deletedAt) {
      message.message = "This message was deleted";
      message.deletedAt = new Date();
      message.reactions = [];
      await message.save();
    }

    const payload = {
      id: String(message._id),
      conversationId: String(message.conversation),
      message: message.message,
      edited: false,
      deleted: true
    };

    req.app.get("io")?.to(`conversation:${message.conversation}`).emit("message-updated", payload);

    res.json({ success: true, message: payload });
  } catch (error) {
    console.error("Delete message error:", error.message);
    res.status(500).json({ success: false, message: "Could not delete message" });
  }
});

// Add, change or remove a reaction
router.post("/messages/:messageId/reactions", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.messageId)) {
      return res.status(400).json({ success: false, message: "Invalid message" });
    }

    const emoji = String(req.body.emoji || "");
    if (!allowedReactions.includes(emoji)) {
      return res.status(400).json({ success: false, message: "Unsupported reaction" });
    }

    const message = await Message.findById(req.params.messageId);
    if (!message) {
      return res.status(404).json({ success: false, message: "Message not found" });
    }

    const conversation = await Conversation.findOne({
      _id: message.conversation,
      participants: req.userId
    });

    if (!conversation) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    if (message.deletedAt) {
      return res.status(400).json({ success: false, message: "Cannot react to a deleted message" });
    }

    const existing = message.reactions.findIndex(
      r => String(r.user) === String(req.userId)
    );

    // Tap the same emoji again to remove it.
    if (existing >= 0 && message.reactions[existing].emoji === emoji) {
      message.reactions.splice(existing, 1);
    } else if (existing >= 0) {
      message.reactions[existing].emoji = emoji;
    } else {
      message.reactions.push({ user: req.userId, emoji });
    }

    await message.save();

    const payload = {
      id: String(message._id),
      conversationId: String(message.conversation),
      reactions: message.reactions.map(r => ({
        userId: String(r.user),
        emoji: r.emoji
      }))
    };

    req.app.get("io")?.to(`conversation:${message.conversation}`).emit("message-updated", payload);

    res.json({ success: true, message: payload });
  } catch (error) {
    console.error("Reaction error:", error.message);
    res.status(500).json({ success: false, message: "Could not update reaction" });
  }
});



// ================= MEDIA MESSAGES (MONGODB GRIDFS) =================

function getMediaBucket() {
  if (!mongoose.connection.db) {
    throw new Error("Database is not connected");
  }
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
    bucketName: "friends_media"
  });
}

// Upload up to 8 files with an optional text caption.
router.post(
  "/media",
  (req, res, next) => mediaUpload.array("files", 8)(req, res, error => {
    if (error) {
      return res.status(400).json({
        success: false,
        message: error.code === "LIMIT_FILE_SIZE"
          ? "Each file must be 25 MB or smaller"
          : error.message
      });
    }
    next();
  }),
  async (req, res) => {
    const uploadedIds = [];

    try {
      const conversationId = String(req.body.conversationId || "");
      const messageText = String(req.body.message || "").trim();
      const replyId = String(req.body.replyTo || "");

      if (!mongoose.isValidObjectId(conversationId)) {
        return res.status(400).json({ success: false, message: "Invalid conversation" });
      }

      if ((!req.files || !req.files.length) && !messageText) {
        return res.status(400).json({ success: false, message: "Add a message or file" });
      }

      if (messageText.length > 4000) {
        return res.status(400).json({ success: false, message: "Caption is too long" });
      }

      const conversation = await Conversation.findOne({
        _id: conversationId,
        participants: req.userId
      });

      if (!conversation) {
        return res.status(403).json({ success: false, message: "Conversation access denied" });
      }

      let replyTo = null;
      if (replyId) {
        if (!mongoose.isValidObjectId(replyId)) {
          return res.status(400).json({ success: false, message: "Invalid reply target" });
        }
        const original = await Message.findOne({
          _id: replyId,
          conversation: conversationId
        });
        if (!original) {
          return res.status(404).json({ success: false, message: "Reply message not found" });
        }
        replyTo = original._id;
      }

      const bucket = getMediaBucket();
      const attachments = [];

      for (const file of (req.files || [])) {
        const safeName = file.originalname
          .replace(/[\\\/]/g, "_")
          .replace(/[^\w.\- ()]/g, "_")
          .slice(0, 150) || "file";

        const stream = bucket.openUploadStream(safeName, {
          contentType: file.mimetype,
          metadata: {
            ownerId: String(req.userId),
            conversationId,
            originalName: safeName
          }
        });

        await new Promise((resolve, reject) => {
          stream.once("error", reject);
          stream.once("finish", resolve);
          stream.end(file.buffer);
        });

        uploadedIds.push(stream.id);

        attachments.push({
          fileId: stream.id,
          name: safeName,
          mimeType: file.mimetype,
          size: file.size
        });
      }

      const saved = await Message.create({
        conversation: conversationId,
        sender: req.userId,
        message: messageText,
        replyTo,
        attachments
      });

      conversation.lastMessage = messageText || (
        attachments.length === 1 ? attachments[0].name : `${attachments.length} files`
      );
      conversation.lastMessageAt = saved.createdAt;
      await conversation.save();

      const payload = {
        id: String(saved._id),
        conversationId,
        senderId: String(req.userId),
        message: saved.message,
        createdAt: saved.createdAt,
        edited: false,
        deleted: false,
        attachments: attachments.map(a => ({
          fileId: String(a.fileId),
          name: a.name,
          mimeType: a.mimeType,
          size: a.size,
          url: `/api/social/media/${a.fileId}`
        })),
        reactions: []
      };

      req.app.get("io")?.to(`conversation:${conversationId}`).emit("new-message", payload);

      res.status(201).json({ success: true, message: payload });
    } catch (error) {
      console.error("Media upload error:", error.message);

      if (uploadedIds.length && mongoose.connection.db) {
        const bucket = getMediaBucket();
        await Promise.all(uploadedIds.map(fileId =>
          bucket.delete(fileId).catch(() => {})
        ));
      }

      res.status(500).json({
        success: false,
        message: "Media upload failed. Please try again."
      });
    }
  }
);

// Download/view a file only if the user belongs to its conversation.
router.get("/media/:fileId", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.fileId)) {
      return res.status(400).json({ success: false, message: "Invalid file ID" });
    }

    const fileId = new mongoose.Types.ObjectId(req.params.fileId);

    const message = await Message.findOne({
      "attachments.fileId": fileId
    });

    if (!message) {
      return res.status(404).json({ success: false, message: "File not found" });
    }

    const conversation = await Conversation.findOne({
      _id: message.conversation,
      participants: req.userId
    }).select("_id");

    if (!conversation) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    const bucket = getMediaBucket();
    const files = await bucket.find({ _id: fileId }).toArray();

    if (!files.length) {
      return res.status(404).json({ success: false, message: "File not found" });
    }

    const file = files[0];
    const name = String(file.metadata?.originalName || file.filename || "download")
      .replace(/["\r\n]/g, "_");

    const mime = String(file.contentType || "application/octet-stream");
    const inline = /^(image\/|video\/|audio\/|application\/pdf)/i.test(mime);

    res.setHeader("Content-Type", mime);
    res.setHeader(
      "Content-Disposition",
      `${inline ? "inline" : "attachment"}; filename="${name}"`
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");

    bucket.openDownloadStream(fileId)
      .on("error", error => {
        console.error("Media download error:", error.message);
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      })
      .pipe(res);
  } catch (error) {
    console.error("Media download route:", error.message);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: "Could not download file" });
    }
  }
});


module.exports = router;
