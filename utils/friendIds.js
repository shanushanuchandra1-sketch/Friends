const User = require("../models/User");
const Counter = require("../models/FriendIdCounter");

function firstName(name) {
  return (String(name || "").trim().split(/\s+/)[0] || "user")
    .toLowerCase().replace(/[^a-z0-9]/g, "") || "user";
}

async function generateFriendId(name, date = new Date()) {
  const year = date.getFullYear();
  const prefix = firstName(name) + String(year).slice(-2);

  for (let attempt = 0; attempt < 20; attempt++) {
    const counter = await Counter.findOneAndUpdate(
      { year },
      { $inc: { sequence: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    const friendId = prefix + String(counter.sequence).padStart(3, "0");
    const exists = await User.exists({ friendId });

    if (!exists) return friendId;
  }

  throw new Error("Could not generate a unique FRIENDS ID");
}

async function sendFriendIdEmail(user) {
  const key = process.env.BREVO_API_KEY;
  const sender = process.env.BREVO_SENDER_EMAIL;

  if (!key || !sender) throw new Error("Brevo settings missing");

  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": key,
      "accept": "application/json",
      "content-type": "application/json"
    },
    body: JSON.stringify({
      sender: {
        name: process.env.BREVO_SENDER_NAME || "FRIENDS",
        email: sender
      },
      to: [{ email: user.email }],
      subject: "Your FRIENDS ID",
      textContent:
        "Hello " + user.name +
        ",\n\nYour permanent FRIENDS ID is: " + user.friendId +
        "\n\nUse this ID to find friends on FRIENDS. Your email remains private.\n\nFRIENDS Team"
    })
  });

  if (!response.ok) {
    throw new Error("Brevo HTTP " + response.status);
  }
}

module.exports = { generateFriendId, sendFriendIdEmail };
