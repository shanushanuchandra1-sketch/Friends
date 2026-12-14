const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { rateLimit } = require("express-rate-limit");
const User = require("../models/User");
const auth = require("../middleware/auth");
const multer = require("multer");
const crypto = require("crypto");
const { generateFriendId, sendFriendIdEmail } = require("../utils/friendIds");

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

const forgotPasswordLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({
    success: false,
    message: "Too many requests. Please try again later."
  })
});

const resetPasswordLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({
    success: false,
    message: "Too many attempts. Please try again later."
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
    friendId: user.friendId || "",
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
    const friendId = await generateFriendId(name);

    const user = await User.create({
      name,
      email,
      friendId,
      passwordHash
    });

    try {
      await sendFriendIdEmail(user);
      user.friendIdEmailSentAt = new Date();
      await user.save();
    } catch (emailError) {
      console.error("FRIENDS ID email pending:", emailError.message);
    }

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


// Request a password reset OTP using Brevo.
router.post("/forgot-password", forgotPasswordLimit, async (req, res) => {
  const genericMessage = "If an account exists for this email, a password reset code will be sent shortly.";

  try {
    const email = String(req.body.email || "").trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid email address"
      });
    }

    if (!process.env.BREVO_API_KEY || !process.env.BREVO_SENDER_EMAIL) {
      return res.status(503).json({
        success: false,
        message: "Password reset email service is not configured yet."
      });
    }

    const user = await User.findOne({ email }).select(
      "+passwordResetOtpHash +passwordResetOtpExpiresAt +passwordResetOtpAttempts +passwordResetOtpLastSentAt"
    );

    if (!user) {
      return res.json({ success: true, message: genericMessage });
    }

    const now = Date.now();
    if (
      user.passwordResetOtpLastSentAt &&
      now - user.passwordResetOtpLastSentAt.getTime() < 60 * 1000
    ) {
      return res.json({ success: true, message: genericMessage });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = crypto.createHash("sha256").update(otp).digest("hex");

    user.passwordResetOtpHash = otpHash;
    user.passwordResetOtpExpiresAt = new Date(now + 10 * 60 * 1000);
    user.passwordResetOtpAttempts = 0;
    user.passwordResetOtpLastSentAt = new Date(now);
    await user.save();

    const emailResponse = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": process.env.BREVO_API_KEY,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify({
        sender: {
          name: process.env.BREVO_SENDER_NAME || "FRIENDS",
          email: process.env.BREVO_SENDER_EMAIL
        },
        to: [{ email: user.email }],
        subject: "FRIENDS - Password Reset Code",
        textContent:
          "Your FRIENDS password reset code is " + otp +
          ". It expires in 10 minutes. If you did not request this, ignore this email.",
        htmlContent:
          "<div style='font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;background:#172744;color:#fff;border-radius:16px'>" +
          "<h2 style='color:#9cefe0'>FRIENDS</h2>" +
          "<p>Your password reset code is:</p>" +
          "<div style='font-size:32px;font-weight:bold;letter-spacing:8px;padding:18px;background:#101d35;text-align:center;border-radius:10px'>" +
          otp +
          "</div><p>This code expires in 10 minutes.</p>" +
          "<p style='color:#aebbd0;font-size:12px'>If you did not request this, you can ignore this email.</p></div>"
      })
    });

    if (!emailResponse.ok) {
      user.passwordResetOtpHash = "";
      user.passwordResetOtpExpiresAt = null;
      user.passwordResetOtpAttempts = 0;
      await user.save();
      const details = await emailResponse.text();
      console.error("Brevo email error:", emailResponse.status, details.slice(0, 500));
      return res.status(502).json({
        success: false,
        message: "Could not send the reset email. Please check the email service settings."
      });
    }

    return res.json({ success: true, message: genericMessage });
  } catch (error) {
    console.error("Forgot password error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Could not process the password reset request."
    });
  }
});

// Verify OTP and set a new password.
router.post("/reset-password", resetPasswordLimit, async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const otp = String(req.body.otp || "").trim();
    const newPassword = String(req.body.newPassword || "");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        success: false,
        message: "Enter your email and the 6-digit code."
      });
    }

    if (newPassword.length < 8 || Buffer.byteLength(newPassword, "utf8") > 72) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters and at most 72 bytes."
      });
    }

    const user = await User.findOne({ email }).select(
      "+passwordResetOtpHash +passwordResetOtpExpiresAt +passwordResetOtpAttempts"
    );

    if (!user || !user.passwordResetOtpHash || !user.passwordResetOtpExpiresAt) {
      return res.status(400).json({
        success: false,
        message: "Invalid or expired code. Request a new code."
      });
    }

    if (user.passwordResetOtpExpiresAt.getTime() < Date.now()) {
      user.passwordResetOtpHash = "";
      user.passwordResetOtpExpiresAt = null;
      user.passwordResetOtpAttempts = 0;
      await user.save();
      return res.status(400).json({
        success: false,
        message: "Code expired. Please request a new code."
      });
    }

    if (user.passwordResetOtpAttempts >= 5) {
      user.passwordResetOtpHash = "";
      user.passwordResetOtpExpiresAt = null;
      user.passwordResetOtpAttempts = 0;
      await user.save();
      return res.status(429).json({
        success: false,
        message: "Too many incorrect codes. Please request a new code."
      });
    }

    const submittedHash = crypto.createHash("sha256").update(otp).digest();
    const savedHash = Buffer.from(user.passwordResetOtpHash, "hex");
    const valid = savedHash.length === submittedHash.length &&
      crypto.timingSafeEqual(savedHash, submittedHash);

    if (!valid) {
      user.passwordResetOtpAttempts += 1;
      if (user.passwordResetOtpAttempts >= 5) {
        user.passwordResetOtpHash = "";
        user.passwordResetOtpExpiresAt = null;
        user.passwordResetOtpAttempts = 0;
      }
      await user.save();
      return res.status(400).json({
        success: false,
        message: "Incorrect code. Please check and try again."
      });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 12);
    user.passwordResetOtpHash = "";
    user.passwordResetOtpExpiresAt = null;
    user.passwordResetOtpAttempts = 0;
    user.passwordResetOtpLastSentAt = null;
    await user.save();

    return res.json({
      success: true,
      message: "Password reset successfully. You can now log in."
    });
  } catch (error) {
    console.error("Reset password error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Could not reset password."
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
