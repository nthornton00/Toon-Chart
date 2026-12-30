// Accounts: keeps the browser's copy of your lists, drawings and settings in
// step with the server. app.js works without this file (signed out).
(() => {
  const DATA = { settings: "charter", drawings: "charter-drawings" };
  const $ = (id) => document.getElementById(id);
  const get = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const set = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* blocked */ } };
  const remove = (key) => { try { localStorage.removeItem(key); } catch { /* blocked */ } };

  let account = get("charter-account"); // {token, email, revision, dirty}
  let timer = null;
  let busy = Promise.resolve();

  const show = (message) => { $("syncstatus").textContent = message; };
  const keep = () => set("charter-account", account);

  async function api(path, method = "GET", body) {
    const headers = { "Content-Type": "application/json" };
    if (account?.token) headers.Authorization = `Bearer ${account.token}`;
    const response = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(typeof json.detail === "string" ? json.detail : "Check the email, and use a password of 8 to 72 characters");
      error.status = response.status;
      throw error;
    }
    return json;
  }

  function render() {
    const signedIn = Boolean(account?.token);
    $("signin").hidden = signedIn;
    $("signedin").hidden = !signedIn;
    $("who").textContent = signedIn ? account.email : "";
  }

  // Replace this browser's copy with the server's, then redraw the page.
  function adopt(remote) {
    for (const [name, key] of Object.entries(DATA)) {
      if (remote.data[name]) set(key, remote.data[name]); else remove(key);
    }
    Object.assign(account, { revision: remote.revision, dirty: false });
    keep();
    location.reload();
  }

  async function upload() {
    if (!account?.token || !account.dirty) return;
    const data = Object.fromEntries(Object.entries(DATA).map(([name, key]) => [name, get(key)]));
    account.dirty = false;
    try {
      const { revision } = await api("/api/me/data", "PUT", { revision: account.revision, data });
      account.revision = revision;
      keep();
      show("Saved");
    } catch (error) {
      account.dirty = true;
      if (error.status === 409) { alert("Your charts were changed on another device. Loading that version."); adopt(await api("/api/me/data")); }
      else fail(error);
    }
  }
  // One save at a time, so revisions stay in order.
  const flush = () => (busy = busy.then(upload));

  function fail(error) {
    if (error.status === 401) {
      delete account.token;
      keep();
      render();
      show("Signed out. Sign in again to sync");
    } else show(`Not synced: ${error.message}`);
  }

  // Check for changes made on other devices.
  async function pull() {
    if (!account?.token) return;
    try {
      await busy;
      const remote = await api("/api/me/data");
      if (remote.revision !== account.revision) adopt(remote);
      else { await flush(); if (!account.dirty) show("Synced"); }
    } catch (error) { fail(error); }
  }

  window.onCharterSave = () => {
    if (!account?.token) return;
    account.dirty = true;
    keep();
    show("Saving…");
    clearTimeout(timer);
    timer = setTimeout(flush, 800);
  };

  async function signIn(path) {
    try {
      const body = { email: $("email").value, password: $("password").value };
      const result = await api(path, "POST", body);
      // Never carry one person's charts into another person's account.
      if (account?.email && account.email !== result.email) Object.values(DATA).forEach(remove);
      account = { ...result, revision: 0, dirty: true };
      keep();
      $("password").value = "";
      render();
      const remote = await api("/api/me/data");
      if (remote.revision > 0) adopt(remote); // existing account: use what's saved there
      else flush(); // new account: upload what is in this browser
    } catch (error) { show(error.message); }
  }

  $("signin").addEventListener("submit", (event) => { event.preventDefault(); signIn("/api/login"); });
  $("register").addEventListener("click", () => { if ($("signin").reportValidity()) signIn("/api/register"); });
  $("signout").addEventListener("click", async () => {
    clearTimeout(timer);
    await flush();
    if (account?.dirty && !confirm("Some changes are not saved yet. Sign out anyway?")) return;
    Object.values(DATA).forEach(remove); // leave nothing behind on a shared computer
    remove("charter-account");
    location.reload();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) pull(); });

  $("account").hidden = false;
  render();
  pull();
})();
