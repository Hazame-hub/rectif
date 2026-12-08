// Rectif Envoi — page de préparation et de suivi.
// La boucle d'envoi tourne dans l'onglet Outlook (owa.js) ; cette page fournit les fichiers un par un
// et tient le journal (chrome.storage.local), qui empêche tout doublon.
const OWA_URLS = [
  "https://outlook.office.com/*",
  "https://outlook.office365.com/*",
  "https://outlook.cloud.microsoft/*",
  "https://outlook.live.com/*",
];
const OWA_HOME = "https://outlook.office.com/mail/";
const MAX_BYTES = 20 * 1024 * 1024;

const $ = (id) => document.getElementById(id);
const state = { files: [], job: null, owaTabId: null };

// ------------------------------------------------------------------ réglages mémorisés
const FIELDS = ["to", "subject", "body", "delay", "testTo"];
async function loadSettings() {
  const { settings = {} } = await chrome.storage.local.get("settings");
  for (const f of FIELDS) if (settings[f] !== undefined) $(f).value = settings[f];
}
function saveSettings() {
  const settings = {};
  for (const f of FIELDS) settings[f] = $(f).value;
  chrome.storage.local.set({ settings });
  renderPreview();
  renderCounts();
}

// ------------------------------------------------------------------ journal
async function getJournal() {
  const { journal = [] } = await chrome.storage.local.get("journal");
  return journal;
}
const keyOf = (to, file) => `${to.trim().toLowerCase()}|${file.name}|${file.size}`;
async function sentKeys() {
  const j = await getJournal();
  return new Set(j.filter((e) => e.status === "envoye" || e.status === "a_verifier").map((e) => e.key));
}
async function addJournal(entry) {
  const j = await getJournal();
  j.push(entry);
  await chrome.storage.local.set({ journal: j });
  renderLog();
}
async function renderLog() {
  const j = await getJournal();
  const rows = j.slice(-200).reverse().map((e) => {
    const cls = e.status === "envoye" ? "ok" : e.status === "test" || e.status === "a_verifier" ? "test" : "bad";
    const label = e.status === "envoye" ? "Envoyé" : e.status === "test" ? "Test" : e.status === "a_verifier" ? `À vérifier dans « Éléments envoyés » — ${e.error || ""}` : `Erreur — ${e.error || ""}`;
    return `<tr><td>${esc(e.file)}</td><td>${esc(e.to)}</td><td class="${cls}">${esc(label)}</td><td>${new Date(e.date).toLocaleString("fr-FR")}</td></tr>`;
  });
  $("log").innerHTML = rows.join("") || `<tr><td colspan="4" class="muted">Rien pour l'instant.</td></tr>`;
}
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ------------------------------------------------------------------ fichiers
function setFiles(list) {
  state.files = [...list].filter((f) => /\.pdf$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name, "fr", { numeric: true }));
  renderCounts();
  renderPreview();
}
async function renderCounts() {
  const n = state.files.length;
  if (!n) {
    $("filesInfo").textContent = "Aucune facture choisie.";
    $("counts").textContent = "";
    return;
  }
  const to = $("to").value.trim();
  const done = to ? await sentKeys() : new Set();
  const already = state.files.filter((f) => done.has(keyOf(to, f))).length;
  const big = state.files.filter((f) => f.size > MAX_BYTES).length;
  $("filesInfo").innerHTML = `<b>${n}</b> facture(s) PDF trouvée(s)` + (already ? ` — dont <b>${already}</b> déjà envoyée(s) à cette adresse` : "") + (big ? ` — <span style="color:var(--red)">${big} trop lourde(s) (> 20 Mo)</span>` : "");
  $("counts").textContent = `${n - already} à envoyer`;
}
const nameNoExt = (f) => f.name.replace(/\.pdf$/i, "");
const fill = (tpl, f) => tpl.replaceAll("{nom}", nameNoExt(f)).replaceAll("{fichier}", f.name);
function renderPreview() {
  const f = state.files[0];
  $("preview").textContent = f ? `Exemple : objet « ${fill($("subject").value, f)} », pièce jointe ${f.name}${$("body").value.trim() ? ", avec texte" : ", sans texte"}.` : "";
}

// ------------------------------------------------------------------ Outlook
async function findOwaTab() {
  const tabs = await chrome.tabs.query({ url: OWA_URLS });
  return tabs.find((t) => t.active) || tabs[0] || null;
}
async function inject(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["owa-main.js"], world: "MAIN" });
  await chrome.scripting.executeScript({ target: { tabId }, files: ["selectors.js", "owa.js"] });
}
async function ping(tabId) {
  try {
    await inject(tabId);
    return await chrome.tabs.sendMessage(tabId, { type: "rectif:ping" });
  } catch (e) {
    return { error: e.message };
  }
}
async function refreshOwa() {
  const pill = $("owaStatus");
  const tab = await findOwaTab();
  state.owaTabId = tab?.id ?? null;
  if (!tab) {
    pill.className = "pill bad";
    pill.textContent = "Outlook n'est pas ouvert dans ce navigateur";
    return null;
  }
  const r = await ping(tab.id);
  if (r?.error) {
    pill.className = "pill warn";
    pill.textContent = "Outlook est ouvert mais pas encore prêt (connexion en cours ?)";
  } else if (r?.running) {
    pill.className = "pill warn";
    pill.textContent = "Un envoi est en cours dans Outlook";
  } else if (r?.ready) {
    pill.className = "pill ok";
    pill.textContent = "Outlook est prêt";
  } else {
    pill.className = "pill warn";
    pill.textContent = "Outlook est ouvert, affichez la boîte de réception";
  }
  return tab;
}
async function openOwa() {
  const tab = await findOwaTab();
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: OWA_HOME, active: true });
  }
}

async function diagnose() {
  const tab = await refreshOwa();
  const box = $("diagReport");
  box.classList.remove("hidden");
  if (!tab) return (box.innerHTML = "Ouvrez d'abord Outlook (bouton « Ouvrir Outlook ») et connectez-vous.");
  const f = state.files[0];
  const to = $("to").value.trim();
  if (!f || !validEmail(to)) {
    box.textContent = "Choisissez d'abord les factures (étape 2) et le destinataire (étape 3) : la vérification prépare un vrai message avec la première facture, puis l'abandonne.";
    return;
  }
  box.textContent = `Vérification en cours dans l'onglet Outlook : un message vers ${to} avec ${f.name} est préparé puis abandonné. Rien n'est envoyé.`;
  await chrome.tabs.update(tab.id, { active: true });
  try {
    const item = { name: f.name, to, subject: fill($("subject").value || "{nom}", f), body: $("body").value.trim() ? fill($("body").value.trim(), f) : "", base64: toBase64(await f.arrayBuffer()) };
    const r = await chrome.tabs.sendMessage(tab.id, { type: "rectif:diagnose", item });
    if (r.error) throw new Error(r.error);
    box.innerHTML = r.report.map((x) => `<div>${x.ok ? "✅" : "❌"} ${esc(x.name)} ${x.detail ? `<span class="muted">— ${esc(x.detail)}</span>` : ""}</div>`).join("");
    const allOk = r.report.every((x) => x.ok);
    box.innerHTML += `<div style="margin-top:6px"><b>${allOk ? "Tout est en ordre." : "Un élément n'a pas été trouvé : prévenez l'admin avec une capture de ce cadre."}</b></div>`;
  } catch (e) {
    box.textContent = `Vérification impossible : ${e.message}`;
  }
  const self = await chrome.tabs.getCurrent();
  if (self) chrome.tabs.update(self.id, { active: true });
}

// ------------------------------------------------------------------ envoi
function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function validEmail(s) {
  return /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(s.trim());
}
async function prepare(isTest) {
  if (!state.files.length) throw new Error("Choisissez d'abord le dossier des factures.");
  const to = (isTest ? $("testTo") : $("to")).value.trim();
  if (!validEmail(to)) throw new Error(isTest ? "Indiquez votre adresse e-mail pour le test." : "L'adresse du destinataire n'est pas valide.");
  const tooBig = state.files.find((f) => f.size > MAX_BYTES);
  if (tooBig) throw new Error(`${tooBig.name} est trop lourde pour un e-mail (> 20 Mo).`);
  let items = state.files;
  if (isTest) items = items.slice(0, 3);
  else {
    const done = await sentKeys();
    items = items.filter((f) => !done.has(keyOf(to, f)));
    if (!items.length) throw new Error("Toutes ces factures ont déjà été envoyées à cette adresse (voir le journal).");
  }
  const tab = await refreshOwa();
  if (!tab) throw new Error("Ouvrez Outlook dans ce navigateur (bouton « Ouvrir Outlook ») et connectez-vous.");
  const r = await ping(tab.id);
  if (r?.error || !r?.ready) throw new Error("Outlook n'est pas prêt : affichez la boîte de réception, puis réessayez.");
  if (r.running) throw new Error("Un envoi est déjà en cours dans Outlook.");
  return {
    jobId: String(Date.now()),
    isTest,
    to,
    subject: $("subject").value || "{nom}",
    body: $("body").value.trim(),
    delayMs: Math.max(3, Number($("delay").value) || 6) * 1000,
    items,
    tabId: tab.id,
    ok: 0,
    ko: 0,
  };
}
function confirmSend(job) {
  return new Promise((resolve) => {
    const mins = Math.ceil((job.items.length * (job.delayMs / 1000 + 8)) / 60);
    $("modalText").innerHTML = `<b>${job.items.length}</b> e-mail(s) vont partir vers <b>${esc(job.to)}</b>, un par facture.<br>Durée estimée : environ <b>${mins} min</b>. Gardez l'onglet Outlook ouvert pendant l'envoi.`;
    $("modalInput").value = "";
    $("modalOk").disabled = true;
    $("modal").classList.remove("hidden");
    $("modalInput").focus();
    $("modalInput").oninput = () => ($("modalOk").disabled = $("modalInput").value !== "ENVOYER");
    const close = (v) => {
      $("modal").classList.add("hidden");
      resolve(v);
    };
    $("modalCancel").onclick = () => close(false);
    $("modalOk").onclick = () => close(true);
  });
}
async function start(isTest) {
  try {
    const job = await prepare(isTest);
    if (!isTest && !(await confirmSend(job))) return;
    state.job = job;
    job.next = 0;
    job.lastActivity = Date.now();
    job.autoResumes = 0;
    setRunning(true);
    $("status").textContent = isTest ? `Test : 3 e-mails vers ${job.to}…` : "Envoi en cours dans l'onglet Outlook…";
    $("bar").style.width = "0";
    await chrome.tabs.sendMessage(job.tabId, {
      type: "rectif:start",
      job: { jobId: job.jobId, count: job.items.length, delayMs: job.delayMs, start: 0 },
    });
    await chrome.tabs.update(job.tabId, { active: true });
  } catch (e) {
    $("status").textContent = `⚠ ${e.message}`;
    setRunning(false);
  }
}
function setRunning(on) {
  for (const id of ["test", "send", "diagnose", "folder", "files"]) $(id).disabled = on;
  $("stop").classList.toggle("hidden", !on);
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  const job = state.job;
  if (!msg.type?.startsWith("rectif:")) return;
  if (!job || msg.jobId !== job.jobId) {
    if (msg.type === "rectif:getItem") reply({ error: "aucun envoi en cours" });
    return;
  }
  job.lastActivity = Date.now();
  if (msg.type === "rectif:paused") {
    job.paused = true;
    $("status").textContent = "⏸ En pause : l'onglet Outlook est caché. Revenez dessus, l'envoi reprend tout seul.";
    return;
  }
  if (msg.type === "rectif:resumed") {
    job.paused = false;
    $("status").textContent = `Envoi repris — ${job.ok} envoyé(s), ${job.ko} erreur(s)`;
    return;
  }
  if (msg.type === "rectif:sending") {
    job.pendingSend = msg.index;
    return;
  }
  if (msg.type === "rectif:getItem") {
    const f = job.items[msg.index];
    if (!f) return reply({ error: "fin" });
    f.arrayBuffer().then((buf) =>
      reply({ index: msg.index, name: f.name, to: job.to, subject: fill(job.subject, f), body: job.body ? fill(job.body, f) : "", base64: toBase64(buf) }),
    );
    return true; // réponse asynchrone
  }
  if (msg.type === "rectif:result") {
    const f = job.items[msg.index];
    if (msg.ok) job.ok++;
    else job.ko++;
    job.next = msg.index + 1;
    job.pendingSend = null;
    addJournal({
      date: new Date().toISOString(),
      key: keyOf(job.to, f),
      file: f.name,
      size: f.size,
      to: job.to,
      subject: fill(job.subject, f),
      status: msg.ok ? (job.isTest ? "test" : "envoye") : msg.maybeSent && !job.isTest ? "a_verifier" : "erreur",
      error: msg.error || "",
      how: msg.how || "",
    });
    $("bar").style.width = `${Math.round((100 * (msg.index + 1)) / job.items.length)}%`;
    $("status").textContent = `${msg.index + 1} / ${job.items.length} — ${job.ok} envoyé(s), ${job.ko} erreur(s). Gardez l'onglet Outlook affiché.`;
    reply({ ok: true });
  }
  if (msg.type === "rectif:finished") {
    setRunning(false);
    const what = msg.paused ? "Envoi mis en pause après 3 erreurs de suite" : msg.stopped ? "Envoi arrêté" : job.isTest ? "Test terminé : vérifiez votre boîte de réception" : "Envoi terminé";
    $("status").textContent = `${what} — ${job.ok} envoyé(s), ${job.ko} erreur(s).${msg.ko ? " Relancez « Envoyer toutes les factures » : seules celles qui restent partiront." : ""}`;
    state.job = null;
    renderCounts();
    reply({ ok: true });
  }
});

// ------------------------------------------------------------------ reprise automatique
// Si Outlook se recharge (mise à jour, session) pendant l'envoi, le script de l'onglet disparaît :
// on le réinjecte et on reprend à la facture suivante. Le journal empêche tout doublon.
async function watchdog() {
  const job = state.job;
  if (!job || job.paused || Date.now() - job.lastActivity < 120000) return;
  const tab = await findOwaTab();
  if (!tab) {
    $("status").textContent = "⚠ L'onglet Outlook a été fermé : rouvrez Outlook, l'envoi reprendra tout seul.";
    return;
  }
  const r = await ping(tab.id);
  if (r?.running && r.jobId === job.jobId) {
    job.lastActivity = Date.now(); // il travaille (Outlook lent) : on attend encore
    return;
  }
  if (!r?.ready) return; // Outlook en cours de chargement
  if (job.autoResumes >= 5) {
    setRunning(false);
    $("status").textContent = `⚠ L'envoi s'est interrompu plusieurs fois. ${job.ok} envoyé(s). Relancez « Envoyer toutes les factures » : seules celles qui restent partiront.`;
    state.job = null;
    return;
  }
  job.autoResumes++;
  job.tabId = tab.id;
  if (job.pendingSend === job.next) {
    // « Envoyer » avait été cliqué juste avant l'interruption : on ne le refait pas, on le signale
    const f = job.items[job.next];
    await addJournal({ date: new Date().toISOString(), key: keyOf(job.to, f), file: f.name, size: f.size, to: job.to, subject: fill(job.subject, f), status: job.isTest ? "erreur" : "a_verifier", error: "Outlook s'est rechargé juste après « Envoyer »" });
    job.next++;
    job.pendingSend = null;
  }
  job.lastActivity = Date.now();
  $("status").textContent = `Outlook s'est rechargé : reprise automatique à la facture ${job.next + 1}…`;
  await chrome.tabs.sendMessage(tab.id, {
    type: "rectif:start",
    job: { jobId: job.jobId, count: job.items.length, delayMs: job.delayMs, start: job.next },
  }).catch(() => {});
}
setInterval(watchdog, 15000);

// ------------------------------------------------------------------ export / remise à zéro du journal
async function exportCsv() {
  const j = await getJournal();
  const head = "date;fichier;destinataire;objet;statut;erreur\n";
  const lines = j.map((e) => [e.date, e.file, e.to, e.subject, e.status, e.error].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";"));
  const blob = new Blob(["﻿" + head + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `rectif-envoi-journal-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function resetJournal() {
  const v = prompt("Effacer le journal permet de renvoyer des factures déjà envoyées.\nTapez EFFACER pour confirmer :");
  if (v !== "EFFACER") return;
  await chrome.storage.local.set({ journal: [] });
  renderLog();
  renderCounts();
}

// ------------------------------------------------------------------ démarrage
$("folder").onchange = (e) => setFiles(e.target.files);
$("files").onchange = (e) => setFiles(e.target.files);
for (const f of FIELDS) $(f).addEventListener("input", saveSettings);
$("openOwa").onclick = openOwa;
$("diagnose").onclick = diagnose;
$("test").onclick = () => start(true);
$("send").onclick = () => start(false);
$("stop").onclick = async () => {
  if (state.job) await chrome.tabs.sendMessage(state.job.tabId, { type: "rectif:stop" }).catch(() => {});
  $("status").textContent = "Arrêt demandé : l'e-mail en cours se termine, puis l'envoi s'arrête.";
};
$("export").onclick = exportCsv;
$("resetJournal").onclick = resetJournal;
window.addEventListener("beforeunload", (e) => {
  if (state.job) {
    e.preventDefault();
    e.returnValue = "";
  }
});

(async () => {
  await loadSettings();
  renderLog();
  renderPreview();
  refreshOwa();
  setInterval(() => !state.job && refreshOwa(), 10000);
})();
