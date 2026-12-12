const $ = id => document.getElementById(id);
let token = "";
let page = 1;
let searchTimer;

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json();
  if (!response.ok || !data.success) throw new Error(data.message || "Request failed");
  return data;
}

$("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  $("loginBtn").disabled = true;
  $("loginBtn").textContent = "PLEASE WAIT...";
  $("loginError").textContent = "";

  try {
    const result = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: $("email").value.trim(),
        password: $("password").value
      })
    });
    const data = await result.json();
    if (!result.ok || !data.success) throw new Error(data.message || "Login failed");

    token = data.token;
    const overview = await request("/api/admin/overview");

    $("login").classList.add("hidden");
    $("dashboard").classList.remove("hidden");
    $("logout").classList.remove("hidden");
    $("adminEmail").textContent = data.user.email;
    showStats(overview.stats);
    await loadUsers();
  } catch (error) {
    token = "";
    $("loginError").textContent = error.message;
  } finally {
    $("loginBtn").disabled = false;
    $("loginBtn").textContent = "SECURE LOGIN";
  }
});

function showStats(stats) {
  for (const key of [
    "totalUsers", "activeUsers", "totalMessages",
    "totalConversations", "suspendedUsers", "bannedUsers"
  ]) {
    $(key).textContent = Number(stats[key] || 0).toLocaleString();
  }
}

async function refreshDashboard() {
  const data = await request("/api/admin/overview");
  showStats(data.stats);
}

async function loadUsers() {
  const query = new URLSearchParams({
    page: String(page),
    limit: "15",
    search: $("search").value.trim()
  });
  const data = await request("/api/admin/users?" + query);
  const list = $("userList");
  list.innerHTML = "";

  if (!data.users.length) {
    list.innerHTML = '<p class="muted">No users found.</p>';
  }

  data.users.forEach(user => {
    const row = document.createElement("div");
    row.className = "user-row";

    const info = document.createElement("div");
    info.className = "user-info";

    const name = document.createElement("strong");
    name.textContent = user.name;

    const email = document.createElement("small");
    email.textContent = user.email;

    const status = document.createElement("span");
    status.className = "user-status";
    status.textContent = user.status || "active";

    info.append(name, email, status);

    const actions = document.createElement("div");
    actions.className = "actions";

    ["active", "suspended", "banned"].forEach(value => {
      const button = document.createElement("button");
      button.textContent = value.toUpperCase();
      if (value !== "active") button.classList.add("danger");
      button.disabled = (user.status || "active") === value;

      button.onclick = async () => {
        if (!confirm(`Change ${user.name} status to ${value}?`)) return;
        try {
          await request(`/api/admin/users/${user._id}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status: value })
          });
          await loadUsers();
          await refreshDashboard();
        } catch (error) {
          alert(error.message);
        }
      };
      actions.appendChild(button);
    });

    row.append(info, actions);
    list.appendChild(row);
  });

  $("pageInfo").textContent =
    `Page ${data.pagination.page} / ${Math.max(1, data.pagination.pages)}`;
  $("previous").disabled = page <= 1;
  $("next").disabled = page >= data.pagination.pages;
}

$("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    page = 1;
    loadUsers().catch(error => alert(error.message));
  }, 300);
});

$("previous").onclick = () => {
  if (page > 1) {
    page--;
    loadUsers().catch(error => alert(error.message));
  }
};

$("next").onclick = () => {
  page++;
  loadUsers().catch(error => alert(error.message));
};

$("refresh").onclick = async () => {
  try {
    await refreshDashboard();
    await loadUsers();
  } catch (error) {
    alert(error.message);
  }
};

$("logout").onclick = () => {
  token = "";
  page = 1;
  $("dashboard").classList.add("hidden");
  $("logout").classList.add("hidden");
  $("login").classList.remove("hidden");
  $("loginForm").reset();
  $("loginError").textContent = "";
};
