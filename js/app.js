import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, sendPasswordResetEmail, updateProfile
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";
import {
  getFirestore, doc, setDoc, getDoc, collection, addDoc, updateDoc,
  deleteDoc, onSnapshot, query, orderBy, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-database.js";
import {
  getStorage, ref as storageRef, uploadBytes, deleteObject
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-storage.js";

import { firebaseConfig } from "./firebase-config.js";
import { currentLang, t, setLangValue } from "./i18n.js";

let app, auth, db, realtimeDb, storage, firebaseReady = false;
let currentUser = null;
let currentUserProfile = null;
let myFilesCache = [];
let myFilesUnsub = null;
let myFilesFilter = "all";
let myFilesSearchTerm = "";

function initializeFirebase() {
  try {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    realtimeDb = getDatabase(app);
    storage = getStorage(app);
    firebaseReady = true;
    handleAuthState();
  } catch (err) {
    console.error("Firebase init failed:", err);
    firebaseReady = false;
  }
}

function applyTranslations() {
  document.documentElement.lang = currentLang;
  document.querySelectorAll("[data-i18n]").forEach(el => {
    el.textContent = t(el.getAttribute("data-i18n"));
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach(el => {
    el.placeholder = t(el.getAttribute("data-i18n-placeholder"));
  });
  document.querySelectorAll(".pw-toggle").forEach(btn => {
    const target = document.getElementById(btn.getAttribute("data-toggle-pw"));
    btn.textContent = (target && target.type === "password") ? t("auth_show") : t("auth_hide");
  });
  document.querySelectorAll("[data-lang]").forEach(b =>
    b.classList.toggle("active", b.getAttribute("data-lang") === currentLang)
  );
  if (currentUser) {
    const name = currentUser.displayName || (currentUser.email || "U").split("@")[0];
    document.getElementById("hero-welcome").textContent = t("hero_welcome", { name });
    document.getElementById("dash-welcome").textContent = `${t("dash_welcome")}, ${name}`;
  }
  renderMyFiles();
  updateDashboard();
}

function switchLanguage(lang) {
  setLangValue(lang);
  applyTranslations();
}

document.querySelectorAll("[data-lang]").forEach(btn => {
  btn.addEventListener("click", () => switchLanguage(btn.getAttribute("data-lang")));
});

function applyTheme(mode) {
  let effective = mode;
  if (mode === "system") {
    effective = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.documentElement.setAttribute("data-theme", effective);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme");
  const next = cur === "dark" ? "light" : "dark";
  applyTheme(next);
  localStorage.setItem("fc_theme", next);
  document.querySelectorAll("[data-theme-choice]").forEach(b =>
    b.classList.toggle("active", b.getAttribute("data-theme-choice") === next)
  );
}

document.getElementById("theme-toggle").addEventListener("click", toggleTheme);
document.querySelectorAll("[data-theme-choice]").forEach(btn => {
  btn.addEventListener("click", () => {
    const choice = btn.getAttribute("data-theme-choice");
    applyTheme(choice);
    localStorage.setItem("fc_theme", choice);
    document.querySelectorAll("[data-theme-choice]").forEach(b => b.classList.toggle("active", b === btn));
  });
});

(function initTheme() {
  const saved = localStorage.getItem("fc_theme") || "light";
  applyTheme(saved);
  document.querySelectorAll("[data-theme-choice]").forEach(b =>
    b.classList.toggle("active", b.getAttribute("data-theme-choice") === saved)
  );
})();

function showToast(message, type) {
  const notifOn = document.getElementById("notif-toggle");
  if (notifOn && !notifOn.checked) return;
  const el = document.createElement("div");
  el.className = "toast" + (type ? " " + type : "");
  el.textContent = message;
  document.getElementById("toast-container").appendChild(el);
  setTimeout(() => { el.remove(); }, 3800);
}

function bytesToSize(bytes) {
  if (!bytes) return "0 KB";
  const kb = bytes / 1024;
  if (kb < 1024) return kb.toFixed(1) + " KB";
  return (kb / 1024).toFixed(1) + " MB";
}

function sanitizeFilename(name) {
  return (name || "").trim().replace(/[\\/:*?"<>|]/g, "-") || "";
}

function mimeFor(ext) {
  const map = {
    txt: "text/plain", html: "text/html", css: "text/css", js: "text/javascript",
    json: "application/json", xml: "application/xml", svg: "image/svg+xml",
    csv: "text/csv", md: "text/markdown"
  };
  return map[ext] || "text/plain";
}

document.getElementById("footer-year").textContent = new Date().getFullYear();

function openModal(id) { document.getElementById(id).hidden = false; }
function closeModal(id) { document.getElementById(id).hidden = true; }

document.querySelectorAll("[data-close-modal]").forEach(btn => {
  btn.addEventListener("click", () => closeModal(btn.getAttribute("data-close-modal")));
});
document.querySelectorAll(".modal-backdrop").forEach(bd => {
  bd.addEventListener("click", (e) => { if (e.target === bd) bd.hidden = true; });
});
document.querySelectorAll(".pw-toggle").forEach(btn => {
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.getAttribute("data-toggle-pw"));
    input.type = input.type === "password" ? "text" : "password";
    btn.textContent = input.type === "password" ? t("auth_show") : t("auth_hide");
  });
});

function buildDrawer() {
  const root = document.getElementById("mobile-drawer-root");
  root.innerHTML = "";
  const backdrop = document.createElement("div");
  backdrop.className = "drawer-backdrop";
  const drawer = document.createElement("div");
  drawer.className = "drawer";
  drawer.setAttribute("role", "dialog");
  drawer.innerHTML = `
    <button class="btn icon-btn drawer-close" aria-label="Close menu">&times;</button>
    <a href="#home">${t("nav_home")}</a>
    <a href="#generator">${t("nav_generator")}</a>
    <a href="#myfiles">${t("nav_myfiles")}</a>
    <a href="#features">${t("nav_features")}</a>
    <a href="#about">${t("nav_about")}</a>
    <hr style="border-color:var(--border);width:100%;">
    ${currentUser
      ? `<a href="#profile">${t("nav_profile")}</a><a href="#settings">${t("nav_settings")}</a><button type="button" class="drawer-link" id="drawer-logout">${t("nav_logout")}</button>`
      : `<button type="button" class="drawer-link" id="drawer-login">${t("nav_login")}</button>`}
  `;
  backdrop.appendChild(drawer);
  root.appendChild(backdrop);
  function close() { root.innerHTML = ""; }
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  drawer.querySelector(".drawer-close").addEventListener("click", close);
  drawer.querySelectorAll("a").forEach(a => a.addEventListener("click", close));
  const dLogin = drawer.querySelector("#drawer-login");
  if (dLogin) dLogin.addEventListener("click", () => { close(); openModal("login-modal"); });
  const dLogout = drawer.querySelector("#drawer-logout");
  if (dLogout) dLogout.addEventListener("click", () => { close(); handleLogout(); });
}
document.getElementById("hamburger-btn").addEventListener("click", buildDrawer);

document.getElementById("login-btn").addEventListener("click", () => {
  if (currentUser) { document.location.hash = "#dashboard"; } else { openModal("login-modal"); }
});
document.getElementById("to-signup").addEventListener("click", () => { closeModal("login-modal"); openModal("signup-modal"); });
document.getElementById("to-login").addEventListener("click", () => { closeModal("signup-modal"); openModal("login-modal"); });
document.getElementById("forgot-link").addEventListener("click", () => { closeModal("login-modal"); openModal("forgot-modal"); });
document.getElementById("gs-login").addEventListener("click", () => { closeModal("guest-save-modal"); openModal("login-modal"); });
document.getElementById("gs-signup").addEventListener("click", () => { closeModal("guest-save-modal"); openModal("signup-modal"); });

function emailValid(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }

async function handleSignup(name, email, password, confirm) {
  const errEl = document.getElementById("signup-error");
  errEl.textContent = "";
  if (!name.trim()) { errEl.textContent = t("err_generic"); return; }
  if (!emailValid(email)) { errEl.textContent = t("err_bad_email"); return; }
  if (password.length < 6) { errEl.textContent = t("err_weak_pw"); return; }
  if (password !== confirm) { errEl.textContent = t("err_pw_mismatch"); return; }
  if (!firebaseReady) { errEl.textContent = t("err_network"); return; }
  const btn = document.getElementById("signup-submit");
  btn.disabled = true;
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: name.trim() });
    await setDoc(doc(db, "users", cred.user.uid), {
      uid: cred.user.uid, name: name.trim(), email,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    closeModal("signup-modal");
    document.getElementById("signup-form").reset();
    showToast(t("toast_signup_ok"), "success");
  } catch (err) {
    console.error(err);
    if (err.code === "auth/email-already-in-use") errEl.textContent = t("err_email_in_use");
    else if (err.code === "auth/invalid-email") errEl.textContent = t("err_bad_email");
    else if (err.code === "auth/weak-password") errEl.textContent = t("err_weak_pw");
    else if (err.code === "auth/network-request-failed") errEl.textContent = t("err_network");
    else errEl.textContent = t("err_generic");
  } finally { btn.disabled = false; }
}

async function handleLogin(email, password) {
  const errEl = document.getElementById("login-error");
  errEl.textContent = "";
  if (!emailValid(email)) { errEl.textContent = t("err_bad_email"); return; }
  if (!firebaseReady) { errEl.textContent = t("err_network"); return; }
  const btn = document.getElementById("login-submit");
  btn.disabled = true;
  try {
    await signInWithEmailAndPassword(auth, email, password);
    closeModal("login-modal");
    document.getElementById("login-form").reset();
    showToast(t("toast_login_ok"), "success");
  } catch (err) {
    console.error(err);
    if (["auth/wrong-password", "auth/user-not-found", "auth/invalid-credential"].includes(err.code)) {
      errEl.textContent = t("err_wrong_creds");
    } else if (err.code === "auth/invalid-email") errEl.textContent = t("err_bad_email");
    else if (err.code === "auth/network-request-failed") errEl.textContent = t("err_network");
    else errEl.textContent = t("err_generic");
  } finally { btn.disabled = false; }
}

async function handleLogout() {
  try {
    if (firebaseReady) await signOut(auth);
    showToast(t("toast_logout_ok"));
    document.location.hash = "#home";
  } catch (err) { console.error(err); showToast(t("err_generic"), "error"); }
}

async function sendPasswordReset(email) {
  const msgEl = document.getElementById("forgot-msg");
  msgEl.textContent = ""; msgEl.style.color = "";
  if (!emailValid(email)) { msgEl.textContent = t("err_bad_email"); msgEl.style.color = "var(--danger)"; return; }
  if (!firebaseReady) { msgEl.textContent = t("err_network"); msgEl.style.color = "var(--danger)"; return; }
  try {
    await sendPasswordResetEmail(auth, email);
    msgEl.textContent = t("toast_reset_sent");
    msgEl.style.color = "var(--success)";
    showToast(t("toast_reset_sent"), "success");
  } catch (err) {
    console.error(err);
    msgEl.textContent = t("err_generic");
    msgEl.style.color = "var(--danger)";
  }
}

function handleAuthState() {
  if (!firebaseReady) return;
  onAuthStateChanged(auth, async (user) => {
    currentUser = user;
    const authOnlyEls = document.querySelectorAll(".auth-only");
    const loginBtn = document.getElementById("login-btn");
    const userChip = document.getElementById("user-chip");
    const heroWelcome = document.getElementById("hero-welcome");
    const saveCloudBtn = document.getElementById("save-cloud-btn");

    if (user) {
      authOnlyEls.forEach(el => el.hidden = false);
      loginBtn.hidden = true;
      userChip.style.display = "inline-flex";
      const name = user.displayName || (user.email || "U").split("@")[0];
      document.getElementById("user-chip-name").textContent = name;
      document.getElementById("user-avatar").textContent = name.charAt(0).toUpperCase();
      heroWelcome.hidden = false;
      heroWelcome.textContent = t("hero_welcome", { name });
      saveCloudBtn.hidden = false;
      document.getElementById("ed-save-cloud").hidden = false;

      try {
        const snap = await getDoc(doc(db, "users", user.uid));
        currentUserProfile = snap.exists() ? snap.data() : { name, email: user.email };
      } catch (e) { currentUserProfile = { name, email: user.email }; }

      document.getElementById("profile-name").value = currentUserProfile.name || name;
      document.getElementById("profile-email").value = user.email || "";
      document.getElementById("profile-created").value =
        user.metadata && user.metadata.creationTime ? new Date(user.metadata.creationTime).toLocaleDateString() : "-";
      document.getElementById("dash-welcome").textContent = `${t("dash_welcome")}, ${name}`;

      subscribeMyFiles(user.uid);
    } else {
      authOnlyEls.forEach(el => el.hidden = true);
      loginBtn.hidden = false;
      userChip.style.display = "none";
      heroWelcome.hidden = true;
      saveCloudBtn.hidden = false;
      document.getElementById("ed-save-cloud").hidden = true;
      currentUserProfile = null;
      unsubscribeMyFiles();
      myFilesCache = [];
      renderMyFiles();
      updateDashboard();
    }
  });
}

document.getElementById("login-form").addEventListener("submit", (e) => {
  e.preventDefault();
  handleLogin(document.getElementById("login-email").value.trim(), document.getElementById("login-password").value);
});
document.getElementById("signup-form").addEventListener("submit", (e) => {
  e.preventDefault();
  handleSignup(
    document.getElementById("signup-name").value,
    document.getElementById("signup-email").value.trim(),
    document.getElementById("signup-password").value,
    document.getElementById("signup-confirm").value
  );
});
document.getElementById("forgot-form").addEventListener("submit", (e) => {
  e.preventDefault();
  sendPasswordReset(document.getElementById("forgot-email").value.trim());
});

document.getElementById("profile-save-btn").addEventListener("click", async () => {
  const msgEl = document.getElementById("profile-msg");
  msgEl.textContent = "";
  if (!currentUser) return;
  const newName = document.getElementById("profile-name").value.trim();
  if (!newName) { msgEl.textContent = t("err_generic"); msgEl.style.color = "var(--danger)"; return; }
  try {
    await updateProfile(currentUser, { displayName: newName });
    await updateDoc(doc(db, "users", currentUser.uid), { name: newName, updatedAt: serverTimestamp() });
    msgEl.textContent = "✓"; msgEl.style.color = "var(--success)";
    document.getElementById("user-chip-name").textContent = newName;
    document.getElementById("user-avatar").textContent = newName.charAt(0).toUpperCase();
    showToast(t("toast_saved"), "success");
  } catch (err) { console.error(err); msgEl.textContent = t("err_generic"); msgEl.style.color = "var(--danger)"; }
});

/* File Generator */
const mainTextarea = document.getElementById("main-textarea");
const filenameInput = document.getElementById("filename-input");
const formatSelect = document.getElementById("format-select");

function updateStats() {
  const val = mainTextarea.value;
  document.getElementById("stat-chars").textContent = val.length;
  document.getElementById("stat-words").textContent = val.trim() ? val.trim().split(/\s+/).length : 0;
  document.getElementById("stat-lines").textContent = val ? val.split(/\n/).length : 0;
}
mainTextarea.addEventListener("input", updateStats);

function generateFile(text, filename, ext) {
  const finalName = (sanitizeFilename(filename) || "my-text") + "." + ext;
  const blob = new Blob([text], { type: mimeFor(ext) + ";charset=utf-8" });
  return { blob, finalName };
}

function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

document.getElementById("generate-btn").addEventListener("click", () => {
  const errEl = document.getElementById("generator-error");
  errEl.textContent = "";
  const text = mainTextarea.value;
  if (!text.trim()) { errEl.textContent = t("err_empty_text"); return; }
  const { blob, finalName } = generateFile(text, filenameInput.value, formatSelect.value);
  downloadFile(blob, finalName);
  showToast(t("toast_downloaded"), "success");
});

document.getElementById("clear-generator-btn").addEventListener("click", () => {
  mainTextarea.value = ""; filenameInput.value = ""; updateStats();
  document.getElementById("generator-error").textContent = "";
});

document.getElementById("save-cloud-btn").addEventListener("click", () => {
  const text = mainTextarea.value;
  if (!text.trim()) { document.getElementById("generator-error").textContent = t("err_empty_text"); return; }
  if (!currentUser) { openModal("guest-save-modal"); showToast(t("toast_login_required")); return; }
  const finalName = (sanitizeFilename(filenameInput.value) || "my-text") + "." + formatSelect.value;
  saveFileToCloud(text, finalName, formatSelect.value);
});

async function saveFileToCloud(content, fileName, format) {
  if (!currentUser || !firebaseReady) return;
  try {
    const blob = new Blob([content], { type: mimeFor(format) });
    const fileDocRef = await addDoc(collection(db, "users", currentUser.uid, "files"), {
      name: fileName, format, size: blob.size, content,
      storagePath: "", favorite: false,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp()
    });
    const path = `users/${currentUser.uid}/files/${fileDocRef.id}/${fileName}`;
    try {
      const sRef = storageRef(storage, path);
      await uploadBytes(sRef, blob);
      await updateDoc(fileDocRef, { storagePath: path });
    } catch (storageErr) {
      console.warn("Storage upload skipped/failed:", storageErr);
    }
    showToast(t("toast_saved"), "success");
  } catch (err) {
    console.error(err);
    showToast(t("err_generic"), "error");
  }
}

function subscribeMyFiles(uid) {
  unsubscribeMyFiles();
  const q = query(collection(db, "users", uid, "files"), orderBy("updatedAt", "desc"));
  myFilesUnsub = onSnapshot(q, (snap) => {
    myFilesCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderMyFiles();
    updateDashboard();
  }, (err) => { console.error("My Files listener error:", err); });
}

function unsubscribeMyFiles() {
  if (myFilesUnsub) { myFilesUnsub(); myFilesUnsub = null; }
}

document.querySelectorAll("[data-filter]").forEach(btn => {
  btn.addEventListener("click", () => {
    myFilesFilter = btn.getAttribute("data-filter");
    document.querySelectorAll("[data-filter]").forEach(b => b.classList.toggle("active", b === btn));
    renderMyFiles();
  });
});

document.getElementById("myfiles-search").addEventListener("input", (e) => {
  myFilesSearchTerm = e.target.value.trim().toLowerCase();
  renderMyFiles();
});

function escapeHtml(s) {
  const d = document.createElement("div");
  d.textContent = s || "";
  return d.innerHTML;
}

function renderMyFiles() {
  const tbody = document.getElementById("myfiles-tbody");
  const emptyEl = document.getElementById("myfiles-empty");
  if (!tbody || !emptyEl) return;
  tbody.innerHTML = "";
  let list = [...myFilesCache];
  if (myFilesFilter === "favorite") list = list.filter(f => f.favorite);
  if (myFilesFilter === "recent") list = list.slice(0, 10);
  if (myFilesSearchTerm) {
    list = list.filter(f =>
      (f.name || "").toLowerCase().includes(myFilesSearchTerm) ||
      (f.format || "").toLowerCase().includes(myFilesSearchTerm)
    );
  }
  if (list.length === 0) { emptyEl.hidden = false; return; } else emptyEl.hidden = true;

  list.forEach(f => {
    const tr = document.createElement("tr");
    const updated = f.updatedAt && f.updatedAt.toDate ? f.updatedAt.toDate().toLocaleDateString() : "-";
    tr.innerHTML = `
      <td>${f.favorite ? '<span class="badge fav">★</span> ' : ''}${escapeHtml(f.name)}</td>
      <td><span class="badge">${escapeHtml(f.format || "")}</span></td>
      <td>${bytesToSize(f.size)}</td>
      <td>${updated}</td>
      <td>
        <div class="file-row-actions">
          <button class="btn btn-sm btn-outline" data-act="open">${t("btn_download").includes("Download") ? "Open" : "খুলুন"}</button>
          <button class="btn btn-sm btn-outline" data-act="rename">✎</button>
          <button class="btn btn-sm btn-outline" data-act="fav">${f.favorite ? "★" : "☆"}</button>
          <button class="btn btn-sm btn-danger" data-act="delete">🗑</button>
        </div>
      </td>
    `;
    tr.querySelector('[data-act="open"]').addEventListener("click", () => openFile(f));
    tr.querySelector('[data-act="rename"]').addEventListener("click", () => renameFilePrompt(f));
    tr.querySelector('[data-act="fav"]').addEventListener("click", () => toggleFavorite(f));
    tr.querySelector('[data-act="delete"]').addEventListener("click", () => deleteMyFile(f));
    tbody.appendChild(tr);
  });
}

function openFile(f) {
  openEditor(f.content || "", f.name, f.format, { cloudId: f.id });
}

async function renameFilePrompt(f) {
  const newBase = prompt(t("th_name"), f.name.replace(/\.[^.]+$/, ""));
  if (newBase === null) return;
  const ext = f.name.split(".").pop();
  const newName = sanitizeFilename(newBase) + "." + ext;
  try {
    await updateDoc(doc(db, "users", currentUser.uid, "files", f.id), { name: newName, updatedAt: serverTimestamp() });
    showToast(t("toast_renamed"), "success");
  } catch (err) { console.error(err); showToast(t("err_generic"), "error"); }
}

async function toggleFavorite(f) {
  try {
    await updateDoc(doc(db, "users", currentUser.uid, "files", f.id), { favorite: !f.favorite, updatedAt: serverTimestamp() });
    showToast(t("toast_favorited"));
  } catch (err) { console.error(err); showToast(t("err_generic"), "error"); }
}

async function deleteMyFile(f) {
  if (!confirm(f.name + " — " + t("th_actions"))) return;
  try {
    await deleteDoc(doc(db, "users", currentUser.uid, "files", f.id));
    if (f.storagePath) {
      try { await deleteObject(storageRef(storage, f.storagePath)); } catch (e) { console.warn("Storage delete skipped:", e); }
    }
    showToast(t("toast_deleted"));
  } catch (err) { console.error(err); showToast(t("err_generic"), "error"); }
}

function updateDashboard() {
  document.getElementById("dash-total").textContent = myFilesCache.length;
  document.getElementById("dash-fav").textContent = myFilesCache.filter(f => f.favorite).length;
  document.getElementById("dash-recent").textContent = Math.min(myFilesCache.length, 10);
  const totalBytes = myFilesCache.reduce((sum, f) => sum + (f.size || 0), 0);
  document.getElementById("dash-storage").textContent = bytesToSize(totalBytes);
}

/* File Upload */
const TEXT_EXTS = ["txt", "html", "css", "js", "json", "xml", "svg", "csv", "md"];
const IMG_EXTS = ["jpg", "jpeg", "png", "webp"];
const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("file-input");

document.getElementById("browse-btn").addEventListener("click", () => fileInput.click());
dropzone.addEventListener("click", () => fileInput.click());
dropzone.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); } });
["dragenter", "dragover"].forEach(ev => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("dragover"); }));
["dragleave", "drop"].forEach(ev => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove("dragover"); }));
dropzone.addEventListener("drop", (e) => { handleFiles(e.dataTransfer.files); });
fileInput.addEventListener("change", (e) => { handleFiles(e.target.files); e.target.value = ""; });

const MAX_SIZE = 8 * 1024 * 1024;
function handleFiles(fileListObj) {
  Array.from(fileListObj).forEach(file => {
    const ext = file.name.split(".").pop().toLowerCase();
    if (file.size > MAX_SIZE) { showToast(t("err_oversized"), "error"); return; }
    if (!TEXT_EXTS.includes(ext) && !IMG_EXTS.includes(ext)) { showToast(t("err_unsupported"), "error"); return; }
    if (IMG_EXTS.includes(ext)) addImageRow(file);
    else addTextFileRow(file, ext);
  });
}

function addTextFileRow(file, ext) {
  const reader = new FileReader();
  reader.onload = () => {
    const content = reader.result;
    const row = document.createElement("div");
    row.className = "file-row";
    row.innerHTML = `
      <span class="file-icon">${ext.toUpperCase().slice(0, 4)}</span>
      <span class="file-meta"><strong>${escapeHtml(file.name)}</strong><span>${bytesToSize(file.size)} · ${ext}</span></span>
      <span class="file-row-actions">
        <button class="btn btn-sm btn-outline" data-act="preview">👁</button>
        <button class="btn btn-sm btn-outline" data-act="edit">✎</button>
        <button class="btn btn-sm btn-outline" data-act="download">⭳</button>
        <button class="btn btn-sm btn-danger" data-act="delete">🗑</button>
      </span>`;
    row.querySelector('[data-act="preview"]').addEventListener("click", () => openEditor(content, file.name, ext, { readOnly: true }));
    row.querySelector('[data-act="edit"]').addEventListener("click", () => openEditor(content, file.name, ext, {}));
    row.querySelector('[data-act="download"]').addEventListener("click", () => downloadFile(new Blob([content], { type: mimeFor(ext) }), file.name));
    row.querySelector('[data-act="delete"]').addEventListener("click", () => row.remove());
    document.getElementById("uploaded-file-list").prepend(row);
  };
  reader.readAsText(file);
}

function addImageRow(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const row = document.createElement("div");
    row.className = "file-row";
    row.innerHTML = `
      <img src="${url}" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:8px;">
      <span class="file-meta"><strong>${escapeHtml(file.name)}</strong><span>${bytesToSize(file.size)} · ${img.naturalWidth}×${img.naturalHeight}</span></span>
      <span class="file-row-actions">
        <button class="btn btn-sm btn-outline" data-act="preview">👁</button>
        <button class="btn btn-sm btn-outline" data-act="download">⭳</button>
        <button class="btn btn-sm btn-danger" data-act="delete">🗑</button>
      </span>`;
    row.querySelector('[data-act="preview"]').addEventListener("click", () => {
      document.getElementById("image-preview-el").src = url;
      document.getElementById("image-preview-meta").textContent = `${file.name} · ${bytesToSize(file.size)} · ${img.naturalWidth}×${img.naturalHeight}`;
      openModal("image-modal");
    });
    row.querySelector('[data-act="download"]').addEventListener("click", () => downloadFile(file, file.name));
    row.querySelector('[data-act="delete"]').addEventListener("click", () => { row.remove(); URL.revokeObjectURL(url); });
    document.getElementById("uploaded-file-list").prepend(row);
  };
  img.src = url;
}

/* File Editor */
let editorHistory = [];
let editorHistoryIndex = -1;
let editorContext = {};
const editorTextarea = document.getElementById("editor-textarea");

function openEditor(content, name, ext, opts = {}) {
  editorContext = { name, ext, ...opts };
  editorTextarea.value = content;
  editorTextarea.readOnly = !!opts.readOnly;
  editorHistory = [content]; editorHistoryIndex = 0;
  document.getElementById("editor-title").textContent = name;
  document.getElementById("ed-json-tools").hidden = ext !== "json";
  document.getElementById("ed-json-status").textContent = "";
  document.getElementById("ed-find-row").hidden = true;
  document.getElementById("ed-save-cloud").hidden = !currentUser;
  openModal("editor-modal");
}

editorTextarea.addEventListener("input", () => {
  editorHistory = editorHistory.slice(0, editorHistoryIndex + 1);
  editorHistory.push(editorTextarea.value);
  editorHistoryIndex = editorHistory.length - 1;
});
document.getElementById("ed-undo").addEventListener("click", () => {
  if (editorHistoryIndex > 0) { editorHistoryIndex--; editorTextarea.value = editorHistory[editorHistoryIndex]; }
});
document.getElementById("ed-redo").addEventListener("click", () => {
  if (editorHistoryIndex < editorHistory.length - 1) { editorHistoryIndex++; editorTextarea.value = editorHistory[editorHistoryIndex]; }
});
document.getElementById("ed-clear").addEventListener("click", () => {
  editorTextarea.value = "";
  editorHistory.push(""); editorHistoryIndex = editorHistory.length - 1;
});
document.getElementById("ed-copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(editorTextarea.value); showToast(t("toast_copied"), "success"); }
  catch (e) { showToast(t("err_generic"), "error"); }
});
document.getElementById("ed-find").addEventListener("click", () => {
  const row = document.getElementById("ed-find-row");
  row.hidden = !row.hidden;
});
document.getElementById("ed-replace-btn").addEventListener("click", () => {
  const find = document.getElementById("ed-find-input").value;
  const replace = document.getElementById("ed-replace-input").value;
  if (!find) return;
  editorTextarea.value = editorTextarea.value.split(find).join(replace);
  editorHistory.push(editorTextarea.value); editorHistoryIndex = editorHistory.length - 1;
});
document.getElementById("ed-json-format").addEventListener("click", () => {
  try {
    editorTextarea.value = JSON.stringify(JSON.parse(editorTextarea.value), null, 2);
    document.getElementById("ed-json-status").textContent = t("toast_json_valid");
    document.getElementById("ed-json-status").style.color = "var(--success)";
  } catch (e) {
    document.getElementById("ed-json-status").textContent = t("toast_json_invalid");
    document.getElementById("ed-json-status").style.color = "var(--danger)";
  }
});
document.getElementById("ed-json-minify").addEventListener("click", () => {
  try {
    editorTextarea.value = JSON.stringify(JSON.parse(editorTextarea.value));
    document.getElementById("ed-json-status").textContent = t("toast_json_valid");
    document.getElementById("ed-json-status").style.color = "var(--success)";
  } catch (e) {
    document.getElementById("ed-json-status").textContent = t("toast_json_invalid");
    document.getElementById("ed-json-status").style.color = "var(--danger)";
  }
});
document.getElementById("ed-json-validate").addEventListener("click", () => {
  try {
    JSON.parse(editorTextarea.value);
    document.getElementById("ed-json-status").textContent = t("toast_json_valid");
    document.getElementById("ed-json-status").style.color = "var(--success)";
    showToast(t("toast_json_valid"), "success");
  } catch (e) {
    document.getElementById("ed-json-status").textContent = t("toast_json_invalid");
    document.getElementById("ed-json-status").style.color = "var(--danger)";
    showToast(t("toast_json_invalid"), "error");
  }
});
document.getElementById("ed-download").addEventListener("click", () => {
  downloadFile(new Blob([editorTextarea.value], { type: mimeFor(editorContext.ext || "txt") }), editorContext.name);
  showToast(t("toast_downloaded"), "success");
});
document.getElementById("ed-save-cloud").addEventListener("click", async () => {
  if (!currentUser) { openModal("guest-save-modal"); return; }
  if (editorContext.cloudId) {
    try {
      await updateDoc(doc(db, "users", currentUser.uid, "files", editorContext.cloudId), {
        content: editorTextarea.value, size: new Blob([editorTextarea.value]).size, updatedAt: serverTimestamp()
      });
      showToast(t("toast_saved"), "success");
    } catch (e) { console.error(e); showToast(t("err_generic"), "error"); }
  } else {
    await saveFileToCloud(editorTextarea.value, editorContext.name, editorContext.ext || "txt");
  }
});

initializeFirebase();
applyTranslations();
updateStats();
