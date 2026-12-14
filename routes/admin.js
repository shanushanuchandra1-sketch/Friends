const express = require("express");
const mongoose = require("mongoose");
const User = require("../models/User");
const Message = require("../models/Message");
const Conversation = require("../models/Conversation");
const adminOnly = require("../middleware/admin");
const { generateFriendId, sendFriendIdEmail } = require("../utils/friendIds");

const router = express.Router();

router.use(adminOnly);

router.get("/overview", async (req, res) => {
  try {
    const [
      totalUsers,
      totalMessages,
      totalConversations,
      activeUsers,
      suspendedUsers,
      bannedUsers,
      recentUsers
    ] = await Promise.all([
      User.countDocuments(),
      Message.countDocuments(),
      Conversation.countDocuments(),
      User.countDocuments({ status: { $in: ["active", null] } }),
      User.countDocuments({ status: "suspended" }),
      User.countDocuments({ status: "banned" }),
      User.find().select("name email friendId status createdAt")
        .sort({ createdAt: -1 }).limit(5)
    ]);

    res.json({
      success: true,
      stats: {
        totalUsers,
        totalMessages,
        totalConversations,
        activeUsers,
        suspendedUsers,
        bannedUsers
      },
      recentUsers
    });
  } catch (error) {
    console.error("Admin overview:", error.message);
    res.status(500).json({
      success: false,
      message: "Could not load dashboard"
    });
  }
});

router.get("/users", async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const search = String(req.query.search || "").trim();

    const filter = {};
    if (search) {
      const safe = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { name: { $regex: safe, $options: "i" } },
        { email: { $regex: safe, $options: "i" } }
      ];
    }

    const [users, total] = await Promise.all([
      User.find(filter)
        .select("name email friendId status createdAt")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      User.countDocuments(filter)
    ]);

    res.json({
      success: true,
      users,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error("Admin users:", error.message);
    res.status(500).json({
      success: false,
      message: "Could not load users"
    });
  }
});

router.patch("/users/:userId/status", async (req, res) => {
  try {
    const userId = req.params.userId;
    const status = String(req.body.status || "");

    if (!mongoose.isValidObjectId(userId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user"
      });
    }

    if (!["active", "suspended", "banned"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid account status"
      });
    }

    const target = await User.findById(userId);

    if (!target) {
      return res.status(404).json({
        success: false,
        message: "User not found"
      });
    }

    if (target.email === req.admin.email) {
      return res.status(403).json({
        success: false,
        message: "You cannot change your own admin status"
      });
    }

    target.status = status;
    await target.save();

    res.json({
      success: true,
      message: `User status changed to ${status}`,
      user: {
        id: String(target._id),
        name: target.name,
        email: target.email,
        status: target.status
      }
    });
  } catch (error) {
    console.error("Admin status update:", error.message);
    res.status(500).json({
      success: false,
      message: "Could not update user"
    });
  }
});


router.get("/friend-ids/status", async (req, res) => {
  try {
    const [total, missing, pending, sent] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({
        $or: [
          { friendId: { $exists: false } },
          { friendId: null },
          { friendId: "" }
        ]
      }),
      User.countDocuments({
        friendId: { $exists: true, $nin: ["", null] },
        $or: [
          { friendIdEmailSentAt: null },
          { friendIdEmailSentAt: { $exists: false } }
        ]
      }),
      User.countDocuments({ friendIdEmailSentAt: { $ne: null } })
    ]);

    res.json({
      success: true,
      total,
      missing,
      pending,
      sent
    });
  } catch (error) {
    console.error("FRIENDS ID status:", error.message);
    res.status(500).json({ success: false, message: "Could not load FRIENDS ID status" });
  }
});

router.post("/friend-ids/assign", async (req, res) => {
  let assigned = 0;

  try {
    const users = await User.find({
      $or: [
        { friendId: { $exists: false } },
        { friendId: null },
        { friendId: "" }
      ]
    }).sort({ createdAt: 1, _id: 1 });

    for (const user of users) {
      const date = user.createdAt || new Date();
      user.friendId = await generateFriendId(user.name, date);
      await user.save();
      assigned++;
    }

    const [missing, pending] = await Promise.all([
      User.countDocuments({
        $or: [
          { friendId: { $exists: false } },
          { friendId: null },
          { friendId: "" }
        ]
      }),
      User.countDocuments({
        friendId: { $exists: true, $nin: ["", null] },
        $or: [
          { friendIdEmailSentAt: null },
          { friendIdEmailSentAt: { $exists: false } }
        ]
      })
    ]);

    res.json({
      success: true,
      assigned,
      missing,
      pending,
      message: assigned
        ? `${assigned} FRIENDS IDs assigned successfully`
        : "All users already have FRIENDS IDs"
    });
  } catch (error) {
    console.error("FRIENDS ID assignment:", error.message);
    res.status(500).json({
      success: false,
      assigned,
      message: `Assignment stopped after ${assigned} users: ${error.message}`
    });
  }
});

router.post("/friend-ids/send", async (req, res) => {
  let sentNow = 0;
  let failed = 0;

  try {
    const users = await User.find({
      friendId: { $exists: true, $nin: ["", null] },
      $or: [
        { friendIdEmailSentAt: null },
        { friendIdEmailSentAt: { $exists: false } }
      ]
    }).sort({ createdAt: 1, _id: 1 }).limit(25);

    for (const user of users) {
      try {
        await sendFriendIdEmail(user);
        user.friendIdEmailSentAt = new Date();
        await user.save();
        sentNow++;
      } catch (error) {
        failed++;
        console.error("FRIENDS ID email failed for", user._id, error.message);
      }
    }

    const pending = await User.countDocuments({
      friendId: { $exists: true, $nin: ["", null] },
      $or: [
        { friendIdEmailSentAt: null },
        { friendIdEmailSentAt: { $exists: false } }
      ]
    });

    res.json({
      success: true,
      sentNow,
      failed,
      pending,
      message: `${sentNow} emails sent; ${failed} failed; ${pending} pending`
    });
  } catch (error) {
    console.error("FRIENDS ID email batch:", error.message);
    res.status(500).json({
      success: false,
      message: "Could not send FRIENDS ID emails"
    });
  }
});

module.exports = router;
