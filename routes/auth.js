const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { rateLimit } = require("express-rate-limit");
const User = require("../models/User");
const auth = require("../middleware/auth");
const multer = require("multer");

const profilePhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    cb(null, /^image\/(jpeg|png|webp)$/.test(file.mimetype));
  }
});

const router = express.Router();

const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({
    success: false,
    message: "Too many failed attempts. Please wait 15 minutes and try again."
  })
});

const registerLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({
    success: false,
    message: "Too many registration attempts. Please try again later."
  })
});

function makeToken(user) {
  return jwt.sign(
    { sub: user._id.toString() },
    process.env.JWT_SECRET,
    { expiresIn: "7d" }
  );
}

function safeUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
    about: user.about || "",
    avatarUrl: user.avatarData
      ? `data:${user.avatarMimeType};base64,${user.avatarData}`
      : "",
    profileVisibility: user.profileVisibility || "public"
  };
}

router.post("/register", registerLimit, async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (name.length < 2 || name.length > 40) {
      return res.status(400).json({
        success: false,
        message: "Name must be 2 to 40 characters"
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid email address"
      });
    }

    if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters and at most 72 bytes"
      });
    }

    const existing = await User.findOne({ email });

    if (existing) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists"
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const user = await User.create({
      name,
      email,
      passwordHash
    });

    res.status(201).json({
      success: true,
      message: "FRIENDS account created successfully",
      token: makeToken(user),
      user: safeUser(user)
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Email already registered"
      });
    }

    console.error("Registration error:", error.message);
    res.status(500).json({
      success: false,
      message: "Registration failed"
    });
  }
});

router.post("/login", loginLimit, async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    const user = await User.findOne({ email }).select("+passwordHash");

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password"
      });
    }

    if (user.status && user.status !== "active") {
      return res.status(403).json({
        success: false,
        message: user.status === "banned"
          ? "This account has been banned"
          : "This account is currently suspended"
      });
    }

    res.json({
      success: true,
      message: "Login successful",
      token: makeToken(user),
      user: safeUser(user)
    });
  } catch (error) {
    console.error("Login error:", error.message);
    res.status(500).json({
      success: false,
      message: "Login failed"
    });
  }
});

router.get("/me", auth, async (req, res) => {
  try {
    const user = await User.findById(req.userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found"
      });
    }

    res.json({
      success: true,
      user: safeUser(user)
    });
  } catch {
    res.status(500).json({
      success: false,
      message: "Could not load profile"
    });
  }
});



// ================= PROFILE SYSTEM ROUTES =================

// Update display name, About and profile visibility preference.
router.patch("/profile", auth, async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const about = String(req.body.about || "").trim();
    const visibility = String(req.body.profileVisibility || "public");

    if (name.length < 2 || name.length > 40) {
      return res.status(400).json({ success: false, message: "Name must be 2 to 40 characters" });
    }
    if (about.length > 160) {
      return res.status(400).json({ success: false, message: "About must be 160 characters or less" });
    }
    if (!["public", "friends", "private"].includes(visibility)) {
      return res.status(400).json({ success: false, message: "Invalid profile visibility" });
    }

    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    user.name = name;
    user.about = about;
    user.profileVisibility = visibility;
    await user.save();

    res.json({ success: true, message: "Profile updated successfully", user: safeUser(user) });
  } catch (error) {
    console.error("Profile update:", error.message);
    res.status(500).json({ success: false, message: "Could not update profile" });
  }
});

// Upload a private profile image (JPEG, PNG or WebP; maximum 2 MB).
router.post("/profile/photo", auth, (req, res, next) => {
  profilePhotoUpload.single("photo")(req, res, error => {
    if (error) {
      return res.status(400).json({ success: false, message: "Photo must be JPEG, PNG or WebP and no larger than 2 MB" });
    }
    next();
  });
}, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "Choose a profile photo first" });
    }

    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    user.avatarData = req.file.buffer.toString("base64");
    user.avatarMimeType = req.file.mimetype;
    await user.save();

    res.json({ success: true, message: "Profile photo updated", user: safeUser(user) });
  } catch (error) {
    console.error("Profile photo:", error.message);
    res.status(500).json({ success: false, message: "Could not update profile photo" });
  }
});

// Change password after verifying the current password.
router.patch("/password", auth, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");

    if (newPassword.length < 8 || Buffer.byteLength(newPassword, "utf8") > 72) {
      return res.status(400).json({ success: false, message: "New password must be at least 8 characters and at most 72 bytes" });
    }

    const user = await User.findById(req.userId).select("+passwordHash");
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      return res.status(400).json({ success: false, message: "Current password is incorrect" });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 12);
    await user.save();

    res.json({ success: true, message: "Password changed successfully. Keep your new password safe." });
  } catch (error) {
    console.error("Password change:", error.message);
    res.status(500).json({ success: false, message: "Could not change password" });
  }
});


module.exports = router;
