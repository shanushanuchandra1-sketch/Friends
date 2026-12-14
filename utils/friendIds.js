const User = require("../models/User");
const Counter = require("../models/FriendIdCounter");

function firstName(name) {
  return (String(name || "").trim().split(/\s+/)[0] || "user")
    .toLowerCase().replace(/[^a-z0-9]/g, "") || "user";
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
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

  const website = (process.env.APP_URL || "https://friends-n4j9.onrender.com")
    .replace(/\/+$/, "");
  const name = escapeHtml(user.name || "Friend");
  const friendId = escapeHtml(user.friendId);
  const websiteSafe = escapeHtml(website);

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Welcome to FRIENDS</title>
</head>
<body style="margin:0;padding:0;background:#eef1f8;font-family:Arial,Helvetica,sans-serif;color:#172744;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">
    Your FRIENDS account is ready. Here is your permanent FRIENDS ID.
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#eef1f8;padding:30px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border-radius:20px;overflow:hidden;">
          <tr>
            <td align="center" style="padding:32px 24px;background:linear-gradient(135deg,#101d35,#28204d,#103b50);">
              <div style="font-size:34px;font-weight:800;letter-spacing:3px;color:#ffffff;">FRIENDS</div>
              <div style="margin-top:9px;font-size:12px;letter-spacing:2px;color:#20b99b;">CONNECT · CHAT · SHARE</div>
            </td>
          </tr>
          <tr>
            <td style="padding:34px 28px 16px;">
              <div style="font-size:25px;font-weight:700;color:#172744;">Welcome, ${name}! 👋</div>
              <p style="font-size:15px;line-height:1.7;color:#59677e;margin:15px 0 22px;">
                Your FRIENDS account has been created successfully. Your permanent FRIENDS ID is ready. Use it to find and connect with your friends.
              </p>
              <div style="padding:22px 16px;text-align:center;background:#f0f4fb;border:1px solid #dce4f2;border-radius:15px;">
                <div style="font-size:12px;font-weight:700;letter-spacing:2px;color:#687994;">YOUR FRIENDS ID</div>
                <div style="margin-top:12px;font-size:30px;font-weight:800;letter-spacing:1px;color:#28204d;word-break:break-word;">${friendId}</div>
                <div style="margin-top:9px;font-size:12px;color:#718097;">Keep this ID safe and share it with your friends.</div>
              </div>
              <div style="text-align:center;padding:28px 0 20px;">
                <a href="${websiteSafe}" style="display:inline-block;padding:15px 32px;background:#20b99b;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;border-radius:10px;">
                  Open FRIENDS &rarr;
                </a>
              </div>
              <p style="font-size:13px;line-height:1.7;color:#687994;text-align:center;margin:0 0 20px;">
                You can also install FRIENDS on your phone from the website when the app installation option is available.
              </p>
              <div style="border-top:1px solid #e7ebf2;padding-top:19px;font-size:13px;line-height:1.7;color:#687994;">
                <strong style="color:#172744;">Your privacy matters.</strong><br>
                Your email address is private and is not shown to other users. Use your FRIENDS ID to connect.
              </div>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:22px;background:#101d35;color:#aebbd0;">
              <div style="font-size:14px;font-weight:700;color:#ffffff;">FRIENDS Team</div>
              <div style="font-size:11px;margin-top:7px;">Connect with the people who matter.</div>
              <div style="font-size:11px;margin-top:10px;">${websiteSafe}</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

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
      to: [{ email: user.email, name: user.name || "Friend" }],
      subject: "Welcome to FRIENDS — Your ID is " + user.friendId,
      textContent:
        "Hello " + (user.name || "Friend") +
        ",\n\nWelcome to FRIENDS!\n\nYour permanent FRIENDS ID: " + user.friendId +
        "\n\nOpen FRIENDS: " + website +
        "\n\nUse your ID to find friends. Your email remains private.\n\nFRIENDS Team",
      htmlContent
    })
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error("Brevo HTTP " + response.status + ": " + details);
  }
}

module.exports = { generateFriendId, sendFriendIdEmail };
