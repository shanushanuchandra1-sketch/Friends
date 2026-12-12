const jwt = require("jsonwebtoken");
const User = require("../models/User");

module.exports = async function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";

  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Login required"
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.sub).select("status");

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Account not found"
      });
    }

    if (user.status && user.status !== "active") {
      return res.status(403).json({
        success: false,
        message: user.status === "banned"
          ? "This account has been banned"
          : "This account is suspended"
      });
    }

    req.userId = decoded.sub;
    next();
  } catch (error) {
    if (error.name === "JsonWebTokenError" ||
        error.name === "TokenExpiredError") {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired login token"
      });
    }

    console.error("Authentication error:", error.message);
    res.status(500).json({
      success: false,
      message: "Authentication failed"
    });
  }
};
