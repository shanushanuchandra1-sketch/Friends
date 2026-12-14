const $ = id => document.getElementById(id);
const authScreen = $("authScreen");
const appScreen = $("appScreen");
const authForm = $("authForm");
const authMessage = $("authMessage");
const nameField = $("nameField");
const nameInput = $("name");
const emailInput = $("email");
const passwordInput = $("password");
const authSubmit = $("authSubmit");

let mode = "login";
let token = null;
let socket = null;
let currentConversation = null;
let currentFriend = null;
let replyTarget = null;
let onlineUsers = new Set();
let currentGroup = null;
let typingTimeout = null;
let searchTimer = null;

async function readResponse(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return {
      success: false,
      message: text || `Request failed (${response.status})`
    };
  }
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });
  const data = await readResponse(response);
  if (!response.ok || !data.success) throw new Error(data.message || "Request failed");
  return data;
}

function showMessage(message, success = false) {
  authMessage.textContent = message;
  authMessage.className = "auth-message" + (success ? " success" : "");
}

function setMode(next) {
  mode = next;
  const registering = mode === "register";
  nameField.classList.toggle("hidden", !registering);
  nameInput.required = registering;
  authSubmit.textContent = registering ? "CREATE ACCOUNT" : "LOGIN";
  $("loginTab").classList.toggle("active", !registering);
  $("registerTab").classList.toggle("active", registering);
  passwordInput.autocomplete = registering ? "new-password" : "current-password";
  showMessage("");
}

$("loginTab").onclick = () => setMode("login");
$("registerTab").onclick = () => setMode("register");

$("togglePassword").onclick = event => {
  const visible = passwordInput.type === "text";
  passwordInput.type = visible ? "password" : "text";
  event.target.textContent = visible ? "SHOW" : "HIDE";
};

authForm.addEventListener("submit", async event => {
  event.preventDefault();
  authSubmit.disabled = true;
  authSubmit.textContent = "PLEASE WAIT...";
  const payload = {
    email: emailInput.value.trim(),
    password: passwordInput.value
  };
  if (mode === "register") payload.name = nameInput.value.trim();

  try {
    const response = await fetch("/api/auth/" + mode, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await readResponse(response);
    if (!response.ok || !data.success) throw new Error(data.message || "Login failed");
    token = data.token;
    await showDashboard(data.user);
  } catch (error) {
    showMessage(error.message);
  } finally {
    authSubmit.disabled = false;
    authSubmit.textContent = mode === "register" ? "CREATE ACCOUNT" : "LOGIN";
  }
});



// ================= FORGOT PASSWORD / EMAIL OTP =================
const forgotPanel = $("forgotPasswordPanel");
const forgotLink = $("forgotPasswordLink");
const forgotMessage = $("forgotMessage");
const forgotEmail = $("forgotEmail");
const resetFields = $("resetFields");
const authTabs = $("loginTab").parentElement;

forgotLink.addEventListener("click", () => {
  forgotEmail.value = emailInput.value.trim();
  authForm.classList.add("hidden");
  authTabs.classList.add("hidden");
  forgotPanel.classList.remove("hidden");
  forgotMessage.textContent = "";
  resetFields.classList.add("hidden");
});

$("backToLogin").addEventListener("click", () => {
  forgotPanel.classList.add("hidden");
  authForm.classList.remove("hidden");
  authTabs.classList.remove("hidden");
  emailInput.value = forgotEmail.value.trim();
  showMessage("");
});

$("sendResetOtp").addEventListener("click", async () => {
  const email = forgotEmail.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    forgotMessage.textContent = "Enter a valid email address.";
    return;
  }

  const button = $("sendResetOtp");
  button.disabled = true;
  button.textContent = "SENDING...";

  try {
    const response = await fetch("/api/auth/forgot-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ friendId })
    });
    const data = await readResponse(response);
    if (!response.ok || !data.success) throw new Error(data.message || "Could not send OTP");

    resetFields.classList.remove("hidden");
    forgotMessage.textContent = data.message;
    forgotMessage.className = "auth-message success";
  } catch (error) {
    forgotMessage.textContent = error.message;
    forgotMessage.className = "auth-message";
  } finally {
    button.disabled = false;
    button.textContent = "SEND OTP";
  }
});

$("resetPasswordBtn").addEventListener("click", async () => {
  const email = forgotEmail.value.trim();
  const otp = $("resetOtp").value.trim();
  const newPassword = $("newResetPassword").value;
  const button = $("resetPasswordBtn");

  if (!/^\d{6}$/.test(otp)) {
    forgotMessage.textContent = "Enter the 6-digit OTP.";
    return;
  }
  if (newPassword.length < 8) {
    forgotMessage.textContent = "New password must be at least 8 characters.";
    return;
  }

  button.disabled = true;
  button.textContent = "RESETTING...";

  try {
    const response = await fetch("/api/auth/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, otp, newPassword })
    });
    const data = await readResponse(response);
    if (!response.ok || !data.success) throw new Error(data.message || "Password reset failed");

    forgotPanel.classList.add("hidden");
    authForm.classList.remove("hidden");
    authTabs.classList.remove("hidden");
    emailInput.value = email;
    passwordInput.value = "";
    $("resetOtp").value = "";
    $("newResetPassword").value = "";
    setMode("login");
    showMessage("Password reset successfully. Please log in.", true);
  } catch (error) {
    forgotMessage.textContent = error.message;
    forgotMessage.className = "auth-message";
  } finally {
    button.disabled = false;
    button.textContent = "RESET PASSWORD";
  }
});


function ensurePresenceElements() {
  const status = $("chatStatus");
  if (!status) return;

  if (!$("presenceStatus")) {
    const presence = document.createElement("small");
    presence.id = "presenceStatus";
    presence.className = "presence-status";
    status.parentNode.insertBefore(presence, status.nextSibling);
  }

  if (!$("typingStatus")) {
    const typing = document.createElement("small");
    typing.id = "typingStatus";
    typing.className = "typing-status";
    typing.textContent = "";
    const presence = $("presenceStatus");
    presence.parentNode.insertBefore(typing, presence.nextSibling);
  }
}

function renderPresence() {
  ensurePresenceElements();

  const presence = $("presenceStatus");
  if (!presence) return;

  if (currentFriend) {
    presence.textContent = onlineUsers.has(String(currentFriend.id))
      ? "● Online"
      : "○ Offline";
    presence.classList.toggle("is-online", onlineUsers.has(String(currentFriend.id)));
  } else if (currentGroup) {
    const count = (currentGroup.members || []).filter(member =>
      onlineUsers.has(String(member.id))
    ).length;
    presence.textContent = `● ${count} member${count === 1 ? "" : "s"} online`;
    presence.classList.toggle("is-online", count > 0);
  } else {
    presence.textContent = "";
    presence.classList.remove("is-online");
  }
}

function sendTypingState(isTyping) {
  if (!currentConversation || !socket?.connected) return;

  socket.emit("typing", {
    conversationId: currentConversation,
    isTyping: Boolean(isTyping)
  });
}

function stopTyping() {
  clearTimeout(typingTimeout);
  sendTypingState(false);
  if ($("typingStatus")) $("typingStatus").textContent = "";
}

async function showDashboard(user) {
  authScreen.classList.add("hidden");
  appScreen.classList.remove("hidden");
  $("userName").textContent = user.name;
  $("userEmail").textContent = user.email;
  $("userAvatar").textContent = user.name.charAt(0).toUpperCase();

  if (socket) socket.disconnect();
  socket = io({ auth: { token } });

  socket.on("connect_error", error => {
    console.error("Socket authentication:", error.message);
  });

  socket.on("online-users", ids => {
    onlineUsers = new Set((ids || []).map(String));
    renderPresence();
  });

  socket.on("typing-status", data => {
    if (data.conversationId !== currentConversation) return;
    if (data.senderId === String(window.friendsUserId)) return;

    const typing = $("typingStatus");
    if (typing) {
      typing.textContent = data.isTyping
        ? (currentGroup ? "Someone is typing…" : "Typing…")
        : "";
    }
  });

  socket.on("new-message", data => {
    if (data.conversationId === currentConversation) {
      renderMessage(data, user.id);
    }
  });

  socket.on("message-updated", data => {
    if (data.conversationId === currentConversation) {
      reloadCurrentMessages().catch(error => console.error(error));
    }
  });

  await Promise.all([loadFriends(), loadRequests()]);
}


// ================= MEDIA + VOICE MESSAGING =================

let selectedMediaFiles = [];
let activeRecorder = null;
let activeRecordStream = null;
let recordedChunks = [];

function formatFileSize(bytes) {
  if (!bytes) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderMediaSelection() {
  const preview = $("mediaPreview");
  if (!preview) return;

  preview.innerHTML = "";

  selectedMediaFiles.forEach((file, index) => {
    const card = document.createElement("div");
    card.className = "selected-media";

    const url = URL.createObjectURL(file);

    if (file.type.startsWith("image/")) {
      const img = document.createElement("img");
      img.src = url;
      img.alt = "Photo preview";
      img.className = "message-image";
      card.appendChild(img);
    } else if (file.type.startsWith("video/")) {
      const video = document.createElement("video");
      video.src = url;
      video.controls = true;
      video.muted = true;
      video.playsInline = true;
      video.preload = "metadata";
      video.className = "message-video";
      card.appendChild(video);
    }

    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.title = "Remove media";
    remove.onclick = () => {
      selectedMediaFiles.splice(index, 1);
      renderMediaSelection();
    };
    card.appendChild(remove);

    preview.appendChild(card);
  });
}

function addSelectedFiles(files) {
  const incoming = Array.from(files || []).filter(file =>
    file.type.startsWith("image/") || file.type.startsWith("video/")
  );

  if (!incoming.length) {
    alert("Please select photos or videos only.");
    return;
  }

  if (selectedMediaFiles.length + incoming.length > 8) {
    alert("You can send up to 8 files at once.");
    return;
  }

  const tooLarge = incoming.find(file => file.size > 25 * 1024 * 1024);
  if (tooLarge) {
    alert(`${tooLarge.name} is larger than 25 MB.`);
    return;
  }

  selectedMediaFiles.push(...incoming);
  renderMediaSelection();
}

$("attachBtn")?.addEventListener("click", () => {
  if (!currentConversation) return alert("Open a chat first.");
  $("mediaInput").click();
});

$("mediaInput")?.addEventListener("change", event => {
  addSelectedFiles(event.target.files);
  event.target.value = "";
});

async function uploadSelectedMedia(caption) {
  if (!currentConversation || !selectedMediaFiles.length) return;

  const formData = new FormData();
  formData.append("conversationId", currentConversation);
  formData.append("message", caption || "");

  if (replyTarget?.id) formData.append("replyTo", replyTarget.id);

  selectedMediaFiles.forEach(file => formData.append("files", file));

  const sendButton = $("sendForm").querySelector('button[type="submit"]');
  sendButton.disabled = true;
  sendButton.textContent = "…";

  try {
    const response = await fetch("/api/social/media", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData
    });

    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || "Media upload failed");
    }

    selectedMediaFiles = [];
    renderMediaSelection();
    $("messageInput").value = "";
    clearReplyTarget();
    stopTyping();
  } catch (error) {
    alert(error.message);
  } finally {
    sendButton.disabled = false;
    sendButton.textContent = "➤";
  }
}

// Voice recording: recorded audio is sent as a normal audio attachment.
$("recordBtn")?.addEventListener("click", async () => {
  const button = $("recordBtn");

  if (activeRecorder && activeRecorder.state === "recording") {
    activeRecorder.stop();
    button.textContent = "🎙";
    button.classList.remove("recording");
    return;
  }

  if (!currentConversation) {
    alert("Open a chat before recording.");
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    alert("Voice recording is not supported by this browser.");
    return;
  }

  try {
    activeRecordStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];

    const preferredType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : (MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "");

    activeRecorder = new MediaRecorder(
      activeRecordStream,
      preferredType ? { mimeType: preferredType } : {}
    );

    activeRecorder.ondataavailable = event => {
      if (event.data && event.data.size) recordedChunks.push(event.data);
    };

    activeRecorder.onstop = () => {
      const type = activeRecorder.mimeType || "audio/webm";
      const extension = type.includes("mp4") ? "m4a" : "webm";
      const blob = new Blob(recordedChunks, { type });
      const voiceFile = new File(
        [blob],
        `voice-message-${Date.now()}.${extension}`,
        { type }
      );

      addSelectedFiles([voiceFile]);

      if (activeRecordStream) {
        activeRecordStream.getTracks().forEach(track => track.stop());
      }

      activeRecordStream = null;
      activeRecorder = null;
      recordedChunks = [];
    };

    activeRecorder.start();
    button.textContent = "⏹";
    button.classList.add("recording");
  } catch (error) {
    alert("Microphone access failed: " + error.message);
    if (activeRecordStream) {
      activeRecordStream.getTracks().forEach(track => track.stop());
    }
    activeRecordStream = null;
  }
});

// Release microphone if the user logs out.
function stopVoiceRecording() {
  if (activeRecorder?.state === "recording") activeRecorder.stop();
  if (activeRecordStream) {
    activeRecordStream.getTracks().forEach(track => track.stop());
  }
  activeRecorder = null;
  activeRecordStream = null;
  recordedChunks = [];
  const button = $("recordBtn");
  if (button) {
    button.textContent = "🎙";
    button.classList.remove("recording");
  }
}

async function loadProtectedMedia(element, url) {
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (!response.ok) {
      throw new Error(`Media request failed: ${response.status}`);
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);

    element.src = objectUrl;

    if (element.tagName === "IMG") {
      element.onclick = () => window.open(objectUrl, "_blank", "noopener");
    }
  } catch (error) {
    console.error("Media loading failed:", error);
    element.alt = "Photo unavailable";
  }
}

function renderMessage(message, myId) {
  const welcome = document.querySelector(".welcome");
  if (welcome) welcome.remove();

  const item = document.createElement("div");
  item.className = "message-item";
  item.dataset.messageId = message.id || "";

  const isMine = message.senderId === myId;
  const bubble = document.createElement("div");
  bubble.className = "bubble" + (isMine ? " mine" : "");

  if (message.senderName && !isMine && !currentFriend) {
    const sender = document.createElement("strong");
    sender.className = "message-sender";

    if (message.senderAvatarUrl) {
      const photo = document.createElement("img");
      photo.src = message.senderAvatarUrl;
      photo.alt = "";
      photo.style.cssText =
        "width:22px;height:22px;object-fit:cover;border-radius:50%;vertical-align:middle;margin-right:6px;";
      bubble.appendChild(photo);
    }

    sender.textContent = message.senderName;
    bubble.appendChild(sender);
  }

  if (message.replyTo) {
    const quote = document.createElement("div");
    quote.className = "reply-quote";
    quote.textContent =
      `${message.replyTo.senderName || "Reply"}: ${message.replyTo.message || ""}`;
    bubble.appendChild(quote);
  }

  if (message.message) {
    const body = document.createElement("div");
    body.className = "message-body";
    body.textContent = message.message;
    bubble.appendChild(body);
  }

  (message.attachments || []).forEach(file => {
    const url = file.url || `/api/social/media/${encodeURIComponent(file.fileId)}`;
    const mime = String(file.mimeType || "");

    if (!mime.startsWith("image/") && !mime.startsWith("video/")) return;

    const media = document.createElement("div");
    media.className = "message-attachment";

    if (mime.startsWith("image/")) {
      const img = document.createElement("img");
      img.alt = "Photo";
      img.loading = "lazy";
      img.className = "message-image";
      media.appendChild(img);
      loadProtectedMedia(img, url);
    } else {
      const video = document.createElement("video");
      video.controls = true;
      video.playsInline = true;
      video.preload = "metadata";
      video.className = "message-video";
      media.appendChild(video);
      loadProtectedMedia(video, url);
    }

    bubble.appendChild(media);
  });

  const time = document.createElement("small");
  time.textContent =
    new Date(message.createdAt).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    }) + (message.edited ? " • edited" : "");
  bubble.appendChild(time);

  item.appendChild(bubble);

  if (message.id) {
    const menu = document.createElement("div");
    menu.className = "message-context-menu hidden";

    const closeMenu = () => menu.classList.add("hidden");

    const addMenuAction = (label, action, className = "") => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "message-menu-action " + className;
      button.textContent = label;
      button.addEventListener("click", async event => {
        event.stopPropagation();
        closeMenu();
        await action();
      });
      menu.appendChild(button);
    };

    addMenuAction("↩  Reply", () => setReplyTarget(message));

    addMenuAction("📋  Copy", async () => {
      const text = message.message || "";
      if (!text) {
        alert("There is no text to copy.");
        return;
      }

      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
        } else {
          throw new Error("Clipboard unavailable");
        }
      } catch {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();

        try {
          if (!document.execCommand("copy")) {
            prompt("Copy message:", text);
          }
        } catch {
          prompt("Copy message:", text);
        }

        textarea.remove();
      }
    });

    if (!message.deleted) {
      const reactions = document.createElement("div");
      reactions.className = "message-menu-reactions";

      ["❤️", "😂", "👍", "😮"].forEach(emoji => {
        const reactionButton = document.createElement("button");
        reactionButton.type = "button";
        reactionButton.textContent = emoji;
        reactionButton.title = "React " + emoji;

        reactionButton.addEventListener("click", async event => {
          event.stopPropagation();
          closeMenu();

          try {
            await api(`/api/social/messages/${message.id}/reactions`, {
              method: "POST",
              body: JSON.stringify({ emoji })
            });
            await reloadCurrentMessages();
          } catch (error) {
            alert(error.message);
          }
        });

        reactions.appendChild(reactionButton);
      });

      menu.appendChild(reactions);
    }

    if (!message.deleted && isMine) {
      addMenuAction("✎  Edit", async () => {
        const updated = prompt("Edit your message:", message.message || "");
        if (updated === null || !updated.trim()) return;

        try {
          await api(`/api/social/messages/${message.id}`, {
            method: "PATCH",
            body: JSON.stringify({ message: updated.trim() })
          });
          await reloadCurrentMessages();
        } catch (error) {
          alert(error.message);
        }
      });

      addMenuAction("🗑  Delete", async () => {
        if (!confirm("Delete this message?")) return;

        try {
          await api(`/api/social/messages/${message.id}`, {
            method: "DELETE"
          });
          await reloadCurrentMessages();
        } catch (error) {
          alert(error.message);
        }
      }, "danger");
    }

    item.appendChild(menu);

    const openMenu = event => {
      if (event) event.preventDefault();

      if (!menu.classList.contains("hidden")) {
        menu.classList.add("hidden");
        return;
      }

      document.querySelectorAll(".message-context-menu").forEach(other => {
        other.classList.add("hidden");
      });

      menu.classList.remove("hidden");

      const rect = item.getBoundingClientRect();
      const menuRect = menu.getBoundingClientRect();
      const margin = 12;

      let left = isMine
        ? rect.right - menuRect.width
        : rect.left;

      left = Math.max(
        margin,
        Math.min(left, window.innerWidth - menuRect.width - margin)
      );

      let top = rect.bottom + 6;

      if (top + menuRect.height > window.innerHeight - margin) {
        top = rect.top - menuRect.height - 6;
      }

      top = Math.max(
        margin,
        Math.min(top, window.innerHeight - menuRect.height - margin)
      );

      menu.style.left = left + "px";
      menu.style.top = top + "px";
    };

    item.addEventListener("contextmenu", event => {
      if (event.target.closest("button, video")) return;
      openMenu(event);
    });

    let pressTimer = null;
    let longPressTriggered = false;

    item.addEventListener("touchstart", event => {
      if (event.target.closest("button, video")) return;

      longPressTriggered = false;
      pressTimer = setTimeout(() => {
        longPressTriggered = true;
        openMenu();
      }, 550);
    }, { passive: true });

    ["touchend", "touchmove", "touchcancel"].forEach(type => {
      item.addEventListener(type, () => {
        clearTimeout(pressTimer);
      }, { passive: true });
    });

    item.addEventListener("click", event => {
      if (longPressTriggered) {
        event.preventDefault();
        event.stopPropagation();
        longPressTriggered = false;
      }
    });
  }

  if (message.reactions?.length) {
    const reactions = document.createElement("div");
    reactions.className = "message-reactions";

    const counts = {};
    message.reactions.forEach(reaction => {
      counts[reaction.emoji] = (counts[reaction.emoji] || 0) + 1;
    });

    reactions.textContent = Object.entries(counts)
      .map(([emoji, count]) => `${emoji} ${count}`)
      .join("  ");

    item.appendChild(reactions);
  }

  $("messages").appendChild(item);
  $("messages").scrollTop = $("messages").scrollHeight;
}

document.addEventListener("click", event => {
  if (event.target.closest(".message-menu-trigger, .message-context-menu")) return;

  document.querySelectorAll(".message-context-menu").forEach(menu => {
    menu.classList.add("hidden");
  });
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    document.querySelectorAll(".message-context-menu").forEach(menu => {
      menu.classList.add("hidden");
    });
  }
});

function setReplyTarget(message) {
  replyTarget = {
    id: message.id,
    senderName: message.senderName || (message.senderId === window.friendsUserId ? "You" : "Message"),
    message: message.message
  };

  let bar = $("replyPreview");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "replyPreview";
    bar.className = "reply-preview";
    $("sendForm").parentNode.insertBefore(bar, $("sendForm"));
  }

  bar.textContent = `Replying to ${replyTarget.senderName}: ${replyTarget.message}`;

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "✕";
  cancel.className = "reply-cancel";
  cancel.onclick = clearReplyTarget;
  bar.appendChild(cancel);
}

function clearReplyTarget() {
  replyTarget = null;
  $("replyPreview")?.remove();
}

async function reloadCurrentMessages() {
  if (!currentConversation) return;

  const history = await api(
    `/api/social/conversations/${currentConversation}/messages`
  );

  $("messages").innerHTML = "";
  if (!history.messages.length) return;

  history.messages.forEach(message => {
    renderMessage(message, window.friendsUserId);
  });
}

function addEmpty(element, text) {
  element.innerHTML = "";
  const note = document.createElement("div");
  note.className = "empty-note";
  note.textContent = text;
  element.appendChild(note);
}

function userCard(user, buttonText, action, secondary = false) {
  const card = document.createElement("div");
  card.className = "user-card";

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.style.width = "34px";
  avatar.style.height = "34px";
  avatar.style.fontSize = "14px";
  avatar.textContent = user.name.charAt(0).toUpperCase();

  if (user.avatarUrl) {
    const photo = document.createElement("img");
    photo.src = user.avatarUrl;
    photo.alt = user.name + " profile photo";
    photo.className = "profile-avatar-image";
    photo.style.cssText = "width:100%;height:100%;object-fit:cover;border-radius:50%;";
    avatar.textContent = "";
    avatar.appendChild(photo);

    avatar.style.cursor = "zoom-in";
    avatar.title = "View profile photo";
    avatar.onclick = (event) => {
      event.stopPropagation();
      openProfilePhoto(user.avatarUrl, user.name);
    };
  }

  const info = document.createElement("div");
  info.className = "user-info";
  const name = document.createElement("strong");
  name.textContent = user.name;
  const friendId = document.createElement("small");
  friendId.textContent = user.friendId || "FRIENDS ID pending";
  info.append(name, friendId);

  const button = document.createElement("button");
  button.className = "mini-btn" + (secondary ? " secondary" : "");
  button.textContent = buttonText;
  button.onclick = action;

  card.append(avatar, info, button);
  return card;
}

async function loadFriends() {
  const data = await api("/api/social/friends");
  const list = $("friendsList");
  list.innerHTML = "";

  if (!data.friends.length) {
    addEmpty(list, "No friends yet. Search for people above.");
    return;
  }

  data.friends.forEach(friend => {
    list.appendChild(userCard(friend, "CHAT", () => openChat(friend), true));
  });
}

async function loadRequests() {
  const data = await api("/api/social/requests");
  const list = $("requestsList");
  list.innerHTML = "";
  $("requestCount").textContent = data.requests.length ? `(${data.requests.length})` : "";

  if (!data.requests.length) {
    addEmpty(list, "No pending requests");
    return;
  }

  data.requests.forEach(request => {
    list.appendChild(userCard(request.user, "ACCEPT", async () => {
      try {
        await api(`/api/social/requests/${request.id}/accept`, { method: "POST" });
        await loadRequests();
        await loadFriends();
      } catch (error) {
        alert(error.message);
      }
    }));
  });
}

$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  const q = $("search").value.trim();
  if (q.length < 2) {
    $("searchResults").innerHTML = "";
    return;
  }
  searchTimer = setTimeout(() => searchUsers(q), 350);
});

async function searchUsers(q) {
  try {
    const data = await api("/api/social/users/search?q=" + encodeURIComponent(q));
    const list = $("searchResults");
    list.innerHTML = "";

    if (!data.users.length) {
      addEmpty(list, "No users found");
      return;
    }

    data.users.forEach(user => {
      let label = "ADD";
      let disabled = false;

      if (user.relation === "friend") {
        label = "FRIEND";
        disabled = true;
      } else if (user.relation === "sent") {
        label = "SENT";
        disabled = true;
      } else if (user.relation === "received") {
        label = "REQUEST";
        disabled = true;
      }

      const card = userCard(user, label, async () => {
        try {
          await api(`/api/social/requests/${user.id}`, { method: "POST" });
          searchUsers(q);
        } catch (error) {
          alert(error.message);
        }
      });

      if (disabled) card.querySelector("button").disabled = true;
      list.appendChild(card);
    });
  } catch (error) {
    console.error(error);
  }
}

async function openChat(friend) {
  try {
    stopTyping();
    currentGroup = null;
    const data = await api(`/api/social/conversations/${friend.id}`, {
      method: "POST"
    });

    currentConversation = data.conversation.id;
    currentFriend = friend;
    $("chatName").textContent = friend.name;
    $("chatStatus").textContent = friend.friendId || "FRIENDS";
    ensurePresenceElements();
    renderPresence();
    $("typingStatus").textContent = "";
    $("messages").innerHTML = "";
    $("sendForm").classList.remove("hidden");

    const history = await api(
      `/api/social/conversations/${currentConversation}/messages`
    );

    if (!history.messages.length) {
      const welcome = document.createElement("div");
      welcome.className = "welcome";
      welcome.textContent = `Say hello to ${friend.name}! 👋`;
      $("messages").appendChild(welcome);
    } else {
      history.messages.forEach(message => {
        renderMessage(message, window.friendsUserId);
      });
    }

    socket.emit("join-conversation", currentConversation, result => {
      if (!result?.success) alert(result?.message || "Could not join chat");
    });
  } catch (error) {
    alert(error.message);
  }
}

$("messageInput").addEventListener("input", () => {
  if (!currentConversation) return;

  sendTypingState(true);
  clearTimeout(typingTimeout);
  typingTimeout = setTimeout(() => {
    sendTypingState(false);
  }, 1000);
});

$("sendForm").addEventListener("submit", async event => {
  event.preventDefault();

  const input = $("messageInput");
  const message = input.value.trim();

  if (!currentConversation) return;
  if (!message && !selectedMediaFiles.length) return;

  if (selectedMediaFiles.length) {
    await uploadSelectedMedia(message);
    return;
  }

  if (!socket?.connected) {
    alert("Chat connection is not ready. Please try again.");
    return;
  }

  const payload = {
    conversationId: currentConversation,
    message,
    replyTo: replyTarget?.id || null
  };

  socket.emit("send-message", payload, result => {
    if (!result?.success) {
      alert(result?.message || "Message could not be sent");
    }
  });

  input.value = "";
  stopTyping();
  clearReplyTarget();
});

function logout() {
  stopVoiceRecording();
  selectedMediaFiles = [];
  renderMediaSelection();
  if (socket) socket.disconnect();
  socket = null;
  token = null;
  currentConversation = null;
  currentGroup = null;
  currentFriend = null;
  clearReplyTarget();
  stopTyping();
  appScreen.classList.add("hidden");
  authScreen.classList.remove("hidden");
  authForm.reset();
  setMode("login");
}

$("logoutBtn").onclick = logout;
setMode("login");

// Keep the current user's ID for message bubble alignment.
const originalShowDashboard = showDashboard;
showDashboard = async function(user) {
  window.friendsUserId = user.id;
  await originalShowDashboard(user);
};

// ================= GROUP CHAT FRONTEND =================

async function loadGroups() {
  try {
    const data = await api("/api/social/groups");
    const list = $("groupsList");
    list.innerHTML = "";

    if (!data.groups.length) {
      addEmpty(list, "No groups yet. Create your first group.");
      return;
    }

    data.groups.forEach(group => {
      const card = document.createElement("div");
      card.className = "user-card group-card";

      const info = document.createElement("div");
      info.className = "user-info";

      const name = document.createElement("strong");
      name.textContent = "👥 " + group.name;

      const count = document.createElement("small");
      count.textContent = `${group.members.length} members`;

      info.append(name, count);

      const open = document.createElement("button");
      open.className = "mini-btn secondary";
      open.textContent = "OPEN";
      open.onclick = () => openGroup(group);

      card.append(info, open);
      list.appendChild(card);
    });
  } catch (error) {
    console.error("Groups:", error.message);
  }
}

async function openGroup(group) {
  try {
    stopTyping();
    currentConversation = group.id;
    currentFriend = null;
    currentGroup = group;

    $("chatName").textContent = "👥 " + group.name;
    $("chatStatus").textContent =
      `${group.members.length} members${group.isAdmin ? " • Group Admin" : ""}`;
    ensurePresenceElements();
    renderPresence();
    $("typingStatus").textContent = "";

    $("messages").innerHTML = "";
    $("sendForm").classList.remove("hidden");

    const history = await api(
      `/api/social/conversations/${currentConversation}/messages`
    );

    if (!history.messages.length) {
      const welcome = document.createElement("div");
      welcome.className = "welcome";
      welcome.textContent = `Welcome to ${group.name}! 👥`;
      $("messages").appendChild(welcome);
    } else {
      history.messages.forEach(message => {
        renderMessage(message, window.friendsUserId);
      });
    }

    socket.emit("join-conversation", currentConversation, result => {
      if (!result?.success) alert(result?.message || "Could not join group");
    });

    const actions = document.createElement("div");
    actions.className = "group-actions";

    if (group.isAdmin) {
      const add = document.createElement("button");
      add.className = "mini-btn";
      add.textContent = "ADD MEMBER";
      add.onclick = async () => {
        const friendId = prompt("Enter your friend's FRIENDS ID:");
        if (!friendId) return;
        try {
          await api(`/api/social/groups/${group.id}/members`, {
            method: "POST",
            body: JSON.stringify({ email })
          });
          alert("Member added successfully");
          await loadGroups();
        } catch (error) {
          alert(error.message);
        }
      };

      const remove = document.createElement("button");
      remove.className = "mini-btn secondary";
      remove.textContent = "REMOVE MEMBER";
      remove.onclick = async () => {
        const friendId = prompt("Enter the member's FRIENDS ID to remove:");
        if (!friendId) return;
        const member = group.members.find(
          item => (item.friendId || "").toLowerCase() === friendId.trim().toLowerCase()
        );
        if (!member) return alert("Member not found in this group");
        if (!confirm(`Remove ${member.name} from this group?`)) return;

        try {
          await api(`/api/social/groups/${group.id}/members/${member.id}`, {
            method: "DELETE"
          });
          alert("Member removed");
          await loadGroups();
        } catch (error) {
          alert(error.message);
        }
      };

      actions.append(add, remove);
    }

    if (group.createdBy?.id !== window.friendsUserId) {
      const leave = document.createElement("button");
      leave.className = "mini-btn danger";
      leave.textContent = "LEAVE GROUP";
      leave.onclick = async () => {
        if (!confirm(`Leave ${group.name}?`)) return;
        try {
          await api(`/api/social/groups/${group.id}/leave`, { method: "POST" });
          currentConversation = null;
          currentGroup = null;
          currentFriend = null;
          $("sendForm").classList.add("hidden");
          $("chatName").textContent = "Welcome to FRIENDS";
          $("chatStatus").textContent = "Connect • Chat • Share";
          $("messages").innerHTML = "";
          await loadGroups();
        } catch (error) {
          alert(error.message);
        }
      };
      actions.append(leave);
    }

    $("chatStatus").appendChild(actions);
  } catch (error) {
    alert(error.message);
  }
}

$("createGroupBtn").addEventListener("click", async () => {
  const name = prompt("Enter group name (2-50 characters):");
  if (!name) return;

  const friendIdsText = prompt(
    "Enter your existing friends' FRIENDS IDs separated by commas.\nYou can leave this empty to create a group with yourself."
  );

  if (friendIdsText === null) return;

  const memberFriendIds = friendIdsText
    .split(",")
    .map(friendId => friendId.trim().toLowerCase())
    .filter(Boolean);

  try {
    const data = await api("/api/social/groups", {
      method: "POST",
      body: JSON.stringify({ name, memberFriendIds })
    });

    alert(data.message);
    await loadGroups();
  } catch (error) {
    alert(error.message);
  }
});

// Extend dashboard loading without changing existing private chat logic.
const previousDashboardForGroups = showDashboard;
showDashboard = async function(user) {
  await previousDashboardForGroups(user);
  await loadGroups();
};




// ================= PROFILE PHOTO VIEWER =================
function openProfilePhoto(src, name) {
  if (!src) return;

  let viewer = document.getElementById("profilePhotoViewer");

  if (!viewer) {
    viewer = document.createElement("div");
    viewer.id = "profilePhotoViewer";
    viewer.innerHTML = `
      <button type="button" class="photo-viewer-close" aria-label="Close">×</button>
      <img alt="Profile photo">
      <div class="photo-viewer-name"></div>
    `;
    viewer.style.cssText = "position:fixed;inset:0;z-index:20000;background:#050b18ed;backdrop-filter:blur(12px);display:none;align-items:center;justify-content:center;flex-direction:column;padding:24px;";
    const image = viewer.querySelector("img");
    image.style.cssText = "width:min(85vw,520px);height:min(75vh,520px);object-fit:contain;border-radius:18px;box-shadow:0 20px 70px #0009;";
    viewer.querySelector(".photo-viewer-close").style.cssText = "position:absolute;top:20px;right:22px;width:42px;height:42px;border:1px solid #526487;border-radius:50%;background:#172744;color:white;font-size:28px;cursor:pointer;";
    viewer.querySelector(".photo-viewer-name").style.cssText = "margin-top:16px;color:white;font-weight:600;";
    viewer.querySelector(".photo-viewer-close").onclick = () => viewer.style.display = "none";
    viewer.addEventListener("click", e => {
      if (e.target === viewer) viewer.style.display = "none";
    });
    document.addEventListener("keydown", e => {
      if (e.key === "Escape") viewer.style.display = "none";
    });
    document.body.appendChild(viewer);
  }

  viewer.querySelector("img").src = src;
  viewer.querySelector("img").alt = name + " profile photo";
  viewer.querySelector(".photo-viewer-name").textContent = name;
  viewer.style.display = "flex";
}

// ================= FRIENDS PROFILE SYSTEM =================
(() => {
  const profileBox = document.querySelector(".profile");
  if (!profileBox) return;

  const editButton = document.createElement("button");
  editButton.type = "button";
  editButton.className = "mini-btn profile-edit-btn";
  editButton.textContent = "EDIT PROFILE";
  editButton.style.marginTop = "10px";
  profileBox.appendChild(editButton);

  const modal = document.createElement("div");
  modal.id = "profileModal";
  modal.className = "profile-modal hidden";
  modal.innerHTML = `
    <div class="profile-dialog">
      <div class="profile-dialog-head">
        <h2>My Profile</h2>
        <button type="button" id="profileClose" class="profile-close">×</button>
      </div>
      <div class="profile-photo-area">
        <div id="profilePhotoPreview" class="profile-photo-preview">F</div>
        <label class="profile-upload-label">
          Change Photo
          <input id="profilePhotoInput" type="file" accept="image/jpeg,image/png,image/webp" hidden>
        </label>
        <small>JPEG, PNG or WebP · Maximum 2 MB</small>
      </div>
      <form id="profileForm">
        <label>Display Name</label>
        <input id="profileName" maxlength="40" required>
        <label>About</label>
        <textarea id="profileAbout" maxlength="160" rows="3" placeholder="Tell your friends about yourself..."></textarea>
        <label>Profile visibility preference</label>
        <select id="profileVisibility">
          <option value="public">Public</option>
          <option value="friends">Friends</option>
          <option value="private">Private</option>
        </select>
        <button class="primary-btn" type="submit">SAVE PROFILE</button>
      </form>
      <div class="profile-password-section">
        <h3>Change Password</h3>
        <form id="passwordForm">
          <label>Current Password</label>
          <input id="currentPassword" type="password" autocomplete="current-password" required>
          <label>New Password</label>
          <input id="newPassword" type="password" minlength="8" autocomplete="new-password" required>
          <button class="primary-btn" type="submit">UPDATE PASSWORD</button>
        </form>
      </div>
      <p id="profileMessage" class="profile-message" aria-live="polite"></p>
    </div>`;
  document.body.appendChild(modal);

  let currentProfile = null;
  let pendingPhoto = null;

  function message(text, error = false) {
    const el = document.getElementById("profileMessage");
    el.textContent = text;
    el.classList.toggle("error", error);
  }

  function applyProfile(user) {
    currentProfile = user;
    document.getElementById("userName").textContent = user.name || "FRIENDS";
    const avatar = document.getElementById("userAvatar");
    avatar.textContent = "";
    avatar.innerHTML = "";
    if (user.avatarUrl) {
      const img = document.createElement("img");
      img.src = user.avatarUrl;
      img.alt = "Profile photo";
      img.className = "profile-avatar-image";
      avatar.appendChild(img);
    } else {
      avatar.textContent = (user.name || "F").charAt(0).toUpperCase();
    }
    document.getElementById("profilePhotoPreview").innerHTML = "";
    if (user.avatarUrl) {
      const img = document.createElement("img");
      img.src = user.avatarUrl;
      img.alt = "Profile photo";
      document.getElementById("profilePhotoPreview").appendChild(img);
    } else {
      document.getElementById("profilePhotoPreview").textContent =
        (user.name || "F").charAt(0).toUpperCase();
    }
  }

  function openModal() {
    if (!currentProfile) return;
    document.getElementById("profileName").value = currentProfile.name || "";
    document.getElementById("profileAbout").value = currentProfile.about || "";
    document.getElementById("profileVisibility").value = currentProfile.profileVisibility || "public";
    document.getElementById("passwordForm").reset();
    document.getElementById("profilePhotoInput").value = "";
    pendingPhoto = null;
    message("");
    applyProfile(currentProfile);
    modal.classList.remove("hidden");
  }

  function closeModal() {
    modal.classList.add("hidden");
  }

  editButton.addEventListener("click", openModal);
  document.getElementById("profileClose").addEventListener("click", closeModal);
  modal.addEventListener("click", event => {
    if (event.target === modal) closeModal();
  });

  document.getElementById("profilePhotoInput").addEventListener("change", event => {
    const file = event.target.files[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
      message("Choose JPEG, PNG or WebP photo up to 2 MB.", true);
      event.target.value = "";
      return;
    }
    pendingPhoto = file;
    const reader = new FileReader();
    reader.onload = () => {
      const preview = document.getElementById("profilePhotoPreview");
      preview.innerHTML = "";
      const img = document.createElement("img");
      img.src = reader.result;
      img.alt = "New profile photo preview";
      preview.appendChild(img);
    };
    reader.readAsDataURL(file);
  });

  document.getElementById("profileForm").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const result = await api("/api/auth/profile", {
        method: "PATCH",
        body: JSON.stringify({
          name: document.getElementById("profileName").value,
          about: document.getElementById("profileAbout").value,
          profileVisibility: document.getElementById("profileVisibility").value
        })
      });
      applyProfile(result.user);

      if (pendingPhoto) {
        const form = new FormData();
        form.append("photo", pendingPhoto);
        const response = await fetch("/api/auth/profile/photo", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: form
        });
        const photoResult = await response.json();
        if (!response.ok || !photoResult.success) throw new Error(photoResult.message || "Photo upload failed");
        applyProfile(photoResult.user);
        pendingPhoto = null;
      }

      message("Profile saved successfully!");
    } catch (error) {
      message(error.message || "Could not save profile", true);
    }
  });

  document.getElementById("passwordForm").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const result = await api("/api/auth/password", {
        method: "PATCH",
        body: JSON.stringify({
          currentPassword: document.getElementById("currentPassword").value,
          newPassword: document.getElementById("newPassword").value
        })
      });
      document.getElementById("passwordForm").reset();
      message(result.message || "Password changed successfully");
    } catch (error) {
      message(error.message || "Could not change password", true);
    }
  });

  const previousShowDashboardForProfile = showDashboard;
  showDashboard = async function(user) {
    await previousShowDashboardForProfile(user);
    try {
      const result = await api("/api/auth/me");
      applyProfile(result.user);
    } catch (error) {
      console.error("Profile loading:", error.message);
      applyProfile(user);
    }
  };
})();


/* ================= FRIENDS PWA INSTALL ================= */
let friendsInstallPrompt = null;

const friendsInstallButtons = [
  $("appInstallTopBtn"),
  $("appInstallSideBtn")
].filter(Boolean);

function showInstallHelp() {
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (isIOS) {
    alert('To install FRIENDS: tap the Share button in Safari, then choose "Add to Home Screen".');
  } else {
    alert('Open FRIENDS in Chrome. Use the browser menu and choose "Install app" or "Add to Home screen".');
  }
}

async function installFriendsApp() {
  if (!friendsInstallPrompt) {
    showInstallHelp();
    return;
  }

  friendsInstallPrompt.prompt();
  await friendsInstallPrompt.userChoice;
  friendsInstallPrompt = null;
}

friendsInstallButtons.forEach(button => {
  button.addEventListener("click", installFriendsApp);
});

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  friendsInstallPrompt = event;
  friendsInstallButtons.forEach(button => {
    button.textContent = "⬇ INSTALL FRIENDS";
  });
});

window.addEventListener("appinstalled", () => {
  friendsInstallPrompt = null;
  friendsInstallButtons.forEach(button => {
    button.textContent = "✓ FRIENDS INSTALLED";
    button.disabled = true;
  });
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js")
      .catch(error => console.error("FRIENDS offline setup:", error));
  });
}
