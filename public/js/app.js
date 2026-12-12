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
let searchTimer = null;

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });
  const data = await response.json();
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
    const data = await response.json();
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

  socket.on("new-message", data => {
    if (data.conversationId === currentConversation) {
      renderMessage(data, user.id);
    }
  });

  await Promise.all([loadFriends(), loadRequests()]);
}

function renderMessage(message, myId) {
  const welcome = document.querySelector(".welcome");
  if (welcome) welcome.remove();

  const bubble = document.createElement("div");
  bubble.className = "bubble" + (message.senderId === myId ? " mine" : "");
  bubble.textContent = message.message;

  const time = document.createElement("small");
  time.textContent = new Date(message.createdAt).toLocaleTimeString([], {
    hour: "2-digit", minute: "2-digit"
  });
  bubble.appendChild(time);
  $("messages").appendChild(bubble);
  $("messages").scrollTop = $("messages").scrollHeight;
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

  const info = document.createElement("div");
  info.className = "user-info";
  const name = document.createElement("strong");
  name.textContent = user.name;
  const email = document.createElement("small");
  email.textContent = user.email;
  info.append(name, email);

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
    const data = await api(`/api/social/conversations/${friend.id}`, {
      method: "POST"
    });

    currentConversation = data.conversation.id;
    currentFriend = friend;
    $("chatName").textContent = friend.name;
    $("chatStatus").textContent = friend.email;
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
        renderMessage(message, $("userEmail").textContent === message.senderEmail
          ? message.senderId : $("userAvatar").dataset.id);
      });
      // Correct own-message styling using the logged-in user ID.
      history.messages.forEach((message, index) => {
        const bubble = $("messages").children[index];
        if (bubble) {
          bubble.classList.toggle("mine", message.senderId === window.friendsUserId);
        }
      });
    }

    socket.emit("join-conversation", currentConversation, result => {
      if (!result?.success) alert(result?.message || "Could not join chat");
    });
  } catch (error) {
    alert(error.message);
  }
}

$("sendForm").addEventListener("submit", event => {
  event.preventDefault();
  const input = $("messageInput");
  const message = input.value.trim();

  if (!message || !currentConversation || !socket?.connected) return;

  socket.emit("send-message", {
    conversationId: currentConversation,
    message
  }, result => {
    if (!result?.success) {
      alert(result?.message || "Message could not be sent");
    }
  });

  input.value = "";
});

function logout() {
  if (socket) socket.disconnect();
  socket = null;
  token = null;
  currentConversation = null;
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
