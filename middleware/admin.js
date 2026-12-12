const User = require("../models/User");
const auth = require("./auth");

module.exports = [
  auth,
  async (req, res, next) => {
    try {
      const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();

      if (!email) {
        return res.status(503).json({
          success: false,
          message: "Admin email is not configured"
        });
      }

      const user = await User.findById(req.userId).select("name email status");

      if (!user || user.email !== email) {
        return res.status(403).json({
          success: false,
          message: "Super Admin access denied"
        });
      }

      if (user.status && user.status !== "active") {
        return res.status(403).json({
          success: false,
          message: "Admin account is not active"
        });
      }

      req.admin = user;
      next();
    } catch {
      res.status(500).json({
        success: false,
        message: "Admin authorization failed"
      });
    }
  }
];
