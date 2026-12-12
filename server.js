const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const path = require("path");

require("dotenv").config();

const Conversation = require("./models/Conversation");
const Message = require("./models/Message");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "2mb" }));

app.use("/api", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100
}));

app.use("/api/auth", require("./routes/auth"));
app.use("/api/social", require("./routes/social"));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    app: "FRIENDS",
    status: "running",
    database: mongoose.connection.readyState === 1 ? "connected" : "disconnected"
  });
});

io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("Authentication required"));

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    socket.userId = decoded.sub;
    next();
  } catch {
    next(new Error("Invalid or expired authentication"));
  }
});

io.on("connection", socket => {
  console.log("Authenticated user connected:", socket.userId);

  socket.on("join-conversation", async (conversationId, callback) => {
    try {
      if (!mongoose.isValidObjectId(conversationId)) {
        return callback?.({ success: false, message: "Invalid conversation" });
      }

      const conversation = await Conversation.findOne({
        _id: conversationId,
        participants: socket.userId
      });

      if (!conversation) {
        return callback?.({ success: false, message: "Access denied" });
      }

      socket.join(`conversation:${conversationId}`);
      callback?.({ success: true });
    } catch {
      callback?.({ success: false, message: "Could not join conversation" });
    }
  });

  socket.on("send-message", async (data, callback) => {
    try {
      const conversationId = String(data?.conversationId || "");
      const messageText = String(data?.message || "").trim();

      if (!mongoose.isValidObjectId(conversationId) ||
          !messageText || messageText.length > 4000) {
        return callback?.({ success: false, message: "Invalid message" });
      }

      const conversation = await Conversation.findOne({
        _id: conversationId,
        participants: socket.userId
      });

      if (!conversation) {
        return callback?.({ success: false, message: "Access denied" });
      }

      const saved = await Message.create({
        conversation: conversation._id,
        sender: socket.userId,
        message: messageText
      });

      conversation.lastMessage = messageText;
      conversation.lastMessageAt = saved.createdAt;
      await conversation.save();

      const payload = {
        id: String(saved._id),
        conversationId: String(conversation._id),
        senderId: socket.userId,
        message: saved.message,
        createdAt: saved.createdAt
      };

      io.to(`conversation:${conversationId}`).emit("new-message", payload);
      callback?.({ success: true, message: payload });
    } catch (error) {
      console.error("Message error:", error.message);
      callback?.({ success: false, message: "Message could not be sent" });
    }
  });

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.userId);
  });
});

async function startServer() {
  try {
    if (!process.env.MONGODB_URI || !process.env.JWT_SECRET) {
      throw new Error("MONGODB_URI or JWT_SECRET is missing in .env");
    }

    await mongoose.connect(process.env.MONGODB_URI);
    console.log("MongoDB connected successfully!");

    server.listen(process.env.PORT || 3000, "0.0.0.0", () => {
      console.log("FRIENDS server started!");
    });
  } catch (error) {
    console.error("FRIENDS startup failed:", error.message);
    process.exit(1);
  }
}

startServer();
