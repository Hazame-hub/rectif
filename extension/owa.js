// Rectif Envoi — pilote Outlook sur le web (exécuté dans l'onglet Outlook, monde isolé de l'extension).
// Reçoit de la page d'envoi la liste des e-mails à faire, puis, pour chacun :
// nouveau message → À → Objet → (texte) → pièce jointe → Envoyer → attendre la fermeture.
(() => {
  if (window.__rectifOwaLoaded) return;
  window.__rectifOwaLoaded = true;

  const S = RECTIF_OWA; // selectors.js
  const localSleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Pause pilotée par le service de l'extension (non ralenti), avec repli sur une minuterie locale.
  async function sleep(ms) {
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      try {
        await chrome.runtime.sendMessage({ type: "rectif:sleep", ms });
        return;
      } catch (_) {}
    }
    await localSleep(ms);
  }
  // Outlook ne se met plus à jour correctement quand son onglet est caché : on attend qu'il revienne.
  let pausedForHidden = false;
  // data-rectif-force-hidden : simule un onglet caché (tests automatiques uniquement)
  const isHidden = () => document.hidden || document.documentElement.dataset.rectifForceHidden === "1";
  async function waitVisible() {
    if (!isHidden()) return false;
    pausedForHidden = true;
    notify({ type: "rectif:paused" });
    showPanel("En pause : l'onglet Outlook est caché", "Revenez sur cet onglet : l'envoi reprend tout seul.");
    await new Promise((resolve) => {
      const h = () => {
        if (!isHidden()) {
          document.removeEventListener("visibilitychange", h);
          resolve();
        }
      };
      document.addEventListener("visibilitychange", h);
    });
    pausedForHidden = false;
    notify({ type: "rectif:resumed" });
    await localSleep(1500); // laisser Outlook se redessiner
    return true;
  }
  let currentJobId = null;
  function notify(msg) {
    if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage || !currentJobId) return;
    chrome.runtime.sendMessage({ ...msg, jobId: currentJobId }).catch(() => {});
  }
  let stopRequested = false;
  let running = false;

  // ------------------------------------------------------------------ recherche d'éléments
  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  }
  function labelOf(el) {
    return (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").trim().replace(/\s+/g, " ");
  }
  function find(spec, root = document) {
    for (const css of spec.css || []) {
      const el = [...root.querySelectorAll(css)].find(visible);
      if (el) return el;
    }
    const roles = spec.roles || [];
    const roleSel = roles.map((r) => `[role="${r}"]`).join(",");
    const tagSel = (spec.tags || []).map((t) => t.toLowerCase()).join(",");
    const candidates = root.querySelectorAll([roleSel, roles.includes("button") ? "button" : "", tagSel, spec.editable ? '[contenteditable="true"]' : ""].filter(Boolean).join(","));
    for (const el of candidates) {
      if (!visible(el)) continue;
      const lab = labelOf(el);
      if (lab && (spec.labels || []).some((re) => re.test(lab))) return el;
    }
    return null;
  }
  async function waitFor(spec, timeout = 15000, root = document) {
    let t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (await waitVisible()) t0 = Date.now();
      const el = find(spec, root);
      if (el) return el;
      await sleep(250);
    }
    return null;
  }
  async function waitGone(el, timeout) {
    let t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (await waitVisible()) t0 = Date.now();
      if (!visible(el)) return true;
      await sleep(300);
    }
    return false;
  }

  // ------------------------------------------------------------------ saisie compatible avec Outlook (React)
  function typeInto(el, text) {
    el.focus();
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
      el.select?.();
      const ok = document.execCommand("insertText", false, text);
      if (!ok || el.value !== text) {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set;
        setter.call(el, text);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    } else {
      const ok = document.execCommand("insertText", false, text);
      if (!ok) {
        el.textContent = text;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
      }
    }
  }
  function click(el) {
    el.scrollIntoView({ block: "center" });
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
    }
    el.click();
  }

  // ------------------------------------------------------------------ pièce jointe
  function b64ToFile(b64, name) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name, { type: "application/pdf", lastModified: Date.now() });
  }
  // Zone du message en cours de rédaction : le plus petit bloc qui contient l'objet et le corps du message.
  function composeRoot() {
    const subject = find(S.subject);
    if (!subject) return null;
    let el = subject.parentElement;
    while (el && el !== document.body) {
      if (find(S.body, el)) return el;
      el = el.parentElement;
    }
    return null;
  }
  // Carte de pièce jointe d'Outlook : élément dont le title est le nom du fichier,
  // ou « option » dont l'aria-label commence par le nom du fichier (« WPO442.pdf Ouvrir 73 Ko »).
  function attachmentCount(name) {
    const root = composeRoot();
    if (!root) return 0;
    let n = 0;
    for (const el of root.querySelectorAll("[title],[aria-label]")) {
      if (el.closest("#rectif-panel") || el.closest('[contenteditable="true"]') || !visible(el)) continue;
      const t = (el.getAttribute("title") || "").trim();
      const a = (el.getAttribute("aria-label") || "").trim();
      if (t === name || a === name || a.startsWith(name + " ")) n++;
    }
    return n;
  }
  const attachmentShown = (name) => attachmentCount(name) > 0;
  async function waitAttachment(name, timeout) {
    let t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (await waitVisible()) t0 = Date.now();
      if (attachmentShown(name)) return true;
      await sleep(400);
    }
    return false;
  }
  function putInInput(input, file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  async function attach(file) {
    // « Joindre un fichier » → « Parcourir cet ordinateur » : Outlook ouvre son champ fichier,
    // que owa-main.js garde dans la page au lieu d'ouvrir la fenêtre de Windows.
    // Jamais un autre champ fichier : certains envoient vers OneDrive (« Charger et partager »).
    document.documentElement.dataset.rectifCapture = "1";
    try {
      document.querySelectorAll("input[data-rectif-captured]").forEach((i) => i.removeAttribute("data-rectif-captured"));
      const btn = find(S.attach);
      if (!btn) throw new Error("bouton « Joindre un fichier » introuvable");
      click(btn);
      const browse = await waitFor(S.browseComputer, 5000);
      if (!browse) throw new Error("option « Parcourir cet ordinateur » introuvable");
      click(browse);
      let input = null;
      const t0 = Date.now();
      while (!input && Date.now() - t0 < 5000) {
        input = document.querySelector("input[data-rectif-captured]");
        if (!input) await sleep(200);
      }
      if (!input) throw new Error("Outlook n'a pas ouvert son champ de pièce jointe");
      putInInput(input, file);
      if (await waitAttachment(file.name, 20000)) return "Parcourir cet ordinateur";
      throw new Error("la pièce jointe n'apparaît pas dans le message");
    } finally {
      delete document.documentElement.dataset.rectifCapture;
    }
  }
  async function waitUploads(timeout = 60000) {
    // Outlook affiche une barre de progression tant que la pièce jointe se charge
    let t0 = Date.now();
    await sleep(800);
    while (Date.now() - t0 < timeout) {
      if (await waitVisible()) t0 = Date.now();
      const busy = [...document.querySelectorAll('[role="progressbar"]')].some(visible);
      if (!busy) return true;
      await sleep(500);
    }
    return false;
  }

  async function discardDraft() {
    const subject = find(S.subject);
    if (!subject) return true;
    const discard = find(S.discard);
    if (!discard) return false;
    click(discard);
    await sleep(800);
    const dlg = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].find(visible);
    if (dlg) {
      const ok = find(S.confirmDiscard, dlg);
      if (ok) click(ok);
    }
    return await waitGone(subject, 8000);
  }

  // Ce qu'Outlook affiche (fenêtre, alerte, bandeau) : joint au message d'erreur pour comprendre.
  function outlookSays() {
    const texts = new Set();
    document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="alert"],[role="status"]').forEach((el) => {
      if (!visible(el) || el.closest("#rectif-panel")) return;
      const t = (el.innerText || "").trim().replace(/\s+/g, " ");
      if (t && t.length > 3) texts.add(t.slice(0, 160));
    });
    return [...texts].slice(0, 3).join(" / ");
  }

  // ------------------------------------------------------------------ un e-mail
  async function sendOne(item, dryRun = false) {
    let step = "ouverture du nouveau message";
    let opened = false;
    let clicked = false; // « Envoyer » cliqué : l'e-mail a pu partir, ne jamais le refaire automatiquement
    try {
      if (find(S.subject)) throw new Error("un message est déjà en cours de rédaction dans Outlook : envoyez-le ou supprimez-le, puis relancez");
      const nm = await waitFor(S.newMail, 20000);
      if (!nm) throw new Error("bouton « Nouveau message » introuvable — Outlook est-il bien ouvert sur la boîte de réception ?");
      click(nm);

      step = "champ Objet";
      const subject = await waitFor(S.subject, 30000);
      if (!subject) throw new Error("le formulaire du nouveau message ne s'est pas ouvert");
      opened = true;

      step = "champ À";
      const to = await waitFor(S.to, 5000);
      if (!to) throw new Error("champ « À » introuvable");
      typeInto(to, item.to);
      await sleep(400);
      // valider l'adresse (Outlook la transforme en « étiquette »)
      document.execCommand("insertText", false, ";");
      await sleep(500);

      step = "objet";
      typeInto(subject, item.subject);
      await sleep(200);

      const body = find(S.body);
      if (item.body) {
        step = "texte du message";
        if (!body) throw new Error("corps du message introuvable");
        body.focus();
        const sel = window.getSelection();
        sel.selectAllChildren(body);
        sel.collapseToStart();
        document.execCommand("insertText", false, item.body);
      }

      step = "pièce jointe";
      const file = b64ToFile(item.base64, item.name);
      const how = await attach(file);
      await waitUploads();

      step = "contrôle avant envoi";
      if (!attachmentShown(item.name)) throw new Error("pièce jointe absente : l'e-mail n'a pas été envoyé");

      step = "envoi";
      const send = await waitFor(S.send, 5000);
      if (!send) throw new Error("bouton « Envoyer » introuvable");
      if (dryRun) {
        const ready = !send.disabled && send.getAttribute("aria-disabled") !== "true";
        const gone = await discardDraft();
        return { ok: ready && gone, how, dryRun: true, error: ready ? (gone ? "" : "brouillon de répétition à supprimer à la main") : "le bouton « Envoyer » n'est pas activé (destinataire non reconnu ?)" };
      }
      notify({ type: "rectif:sending", index: item.index });
      click(send);
      clicked = true;
      // fenêtre de confirmation éventuelle
      await sleep(1200);
      const dlg = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].find(visible);
      if (dlg && visible(subject)) {
        const ok = find(S.confirmSend, dlg);
        if (ok) click(ok);
      }
      if (!(await waitGone(subject, 45000))) throw new Error("le message ne s'est pas fermé après « Envoyer » (adresse invalide ou fenêtre d'avertissement ?)");
      return { ok: true, how };
    } catch (e) {
      // brouillon raté : on le supprime pour que le suivant puisse partir (il n'a pas été envoyé)
      let note = "";
      const said = outlookSays();
      if (said) note += ` | Outlook affiche : « ${said} »`;
      if (opened && find(S.subject)) note += (await discardDraft()) ? " (brouillon supprimé)" : " (brouillon à supprimer à la main)";
      return { ok: false, maybeSent: clicked, error: `${step} : ${e.message}${note}` };
    }
  }

  // ------------------------------------------------------------------ vérification (répétition complète, n'envoie rien)
  async function diagnose(item) {
    const report = [];
    const add = (name, ok, detail = "") => report.push({ name, ok, detail });
    const nm = await waitFor(S.newMail, 8000);
    add("Bouton « Nouveau message »", !!nm);
    if (!nm) return report;
    if (find(S.subject)) {
      add("Aucun message déjà ouvert", false, "un brouillon est ouvert dans Outlook : envoyez-le ou abandonnez-le d'abord");
      return report;
    }
    if (!item) {
      add("Répétition", false, "choisissez d'abord les factures et le destinataire");
      return report;
    }
    const r = await sendOne(item, true);
    if (r.ok) {
      add("Destinataire, objet et pièce jointe remplis", true, `${item.to} · « ${item.subject} » · ${item.name}`);
      add("Bouton « Envoyer » prêt", true);
      add("Brouillon de répétition abandonné (rien n'a été envoyé)", true);
    } else {
      add("Répétition", false, r.error);
    }
    return report;
  }

  // ------------------------------------------------------------------ bandeau de suivi dans Outlook
  let panel;
  function showPanel(text, sub = "", done = false) {
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "rectif-panel";
      panel.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px">
          <span style="width:22px;height:22px;border-radius:6px;background:#5e6ad2;color:#fff;display:grid;place-items:center;font-weight:700;font-size:12px">R</span>
          <b style="font-size:13px">Rectif Envoi</b>
          <span style="flex:1"></span>
          <button id="rectif-stop" style="border:1px solid rgba(255,255,255,.2);background:transparent;color:#f7f8f8;border-radius:6px;padding:4px 10px;cursor:pointer;font:inherit">Arrêter</button>
        </div>
        <div id="rectif-text" style="margin-top:10px;font-size:13px"></div>
        <div style="height:4px;border-radius:9px;background:rgba(255,255,255,.1);margin-top:8px;overflow:hidden"><div id="rectif-bar" style="height:100%;width:0;background:#5e6ad2;transition:width .3s"></div></div>
        <div id="rectif-sub" style="margin-top:8px;font-size:12px;color:#8a8f98"></div>
        <div style="margin-top:8px;font-size:11.5px;color:#f2c94c">Ne fermez pas cet onglet et ne touchez pas à Outlook pendant l'envoi.</div>`;
      Object.assign(panel.style, {
        position: "fixed", right: "16px", bottom: "16px", zIndex: 2147483647, width: "340px", padding: "14px",
        background: "#151618", color: "#f7f8f8", border: "1px solid rgba(255,255,255,.12)", borderRadius: "12px",
        boxShadow: "0 16px 48px rgba(0,0,0,.45)", font: "13px/1.4 Inter,'Segoe UI',system-ui,sans-serif",
      });
      document.body.appendChild(panel);
      panel.querySelector("#rectif-stop").onclick = () => {
        if (running) {
          stopRequested = true;
          panel.querySelector("#rectif-stop").textContent = "Arrêt après cet e-mail…";
        } else panel.remove(), (panel = null);
      };
    }
    panel.querySelector("#rectif-text").textContent = text;
    panel.querySelector("#rectif-sub").textContent = sub;
    if (done) panel.querySelector("#rectif-stop").textContent = "Fermer";
  }
  function setBar(p) {
    if (panel) panel.querySelector("#rectif-bar").style.width = `${Math.round(p * 100)}%`;
  }

  // ------------------------------------------------------------------ boucle d'envoi
  // La boucle tourne ici (onglet Outlook visible), pas dans la page d'envoi : un onglet caché est ralenti par le navigateur.
  async function run(job) {
    running = true;
    stopRequested = false;
    currentJobId = job.jobId;
    let ok = 0, ko = 0, errorsInRow = 0;
    const start = job.start || 0;
    for (let i = start; i < job.count; i++) {
      if (stopRequested) break;
      await waitVisible();
      const item = await chrome.runtime.sendMessage({ type: "rectif:getItem", jobId: job.jobId, index: i }).catch(() => null);
      if (!item || item.error) {
        showPanel("Envoi interrompu", "La page Rectif Envoi a été fermée ou rechargée.", true);
        break;
      }
      showPanel(`${i + 1} / ${job.count} — ${item.name}`, `${ok} envoyé(s), ${ko} erreur(s)`);
      setBar(i / job.count);
      let res = await sendOne(item);
      // nouvel essai unique, seulement si l'e-mail n'est certainement pas parti
      if (!res.ok && !res.maybeSent && !stopRequested) {
        showPanel(`${i + 1} / ${job.count} — ${item.name}`, "Nouvel essai dans 15 secondes…");
        await sleep(15000);
        const second = await sendOne(item);
        res = second.ok ? { ...second, retried: true } : { ...second, error: `${second.error} (après un nouvel essai)` };
      }
      if (res.ok) ok++, (errorsInRow = 0);
      else ko++, errorsInRow++;
      await chrome.runtime.sendMessage({ type: "rectif:result", jobId: job.jobId, index: i, ...res }).catch(() => {});
      if (errorsInRow >= 3) {
        showPanel("Envoi mis en pause", "3 factures de suite en erreur : vérifiez Outlook, puis relancez depuis la page Rectif Envoi.", true);
        running = false;
        await chrome.runtime.sendMessage({ type: "rectif:finished", jobId: job.jobId, ok, ko, paused: true }).catch(() => {});
        return;
      }
      setBar((i + 1) / job.count);
      if (i < job.count - 1 && !stopRequested) await sleep(job.delayMs);
    }
    running = false;
    const msg = stopRequested ? "Envoi arrêté" : "Envoi terminé";
    showPanel(msg, `${ok} envoyé(s), ${ko} erreur(s). Les e-mails partis sont dans « Éléments envoyés ».`, true);
    await chrome.runtime.sendMessage({ type: "rectif:finished", jobId: job.jobId, ok, ko, stopped: stopRequested }).catch(() => {});
  }

  window.__rectifTest = { sendOne, diagnose, find };
  if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return; // hors extension (tests)
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === "rectif:ping") {
      reply({ ok: true, running, ready: !!find(S.newMail), jobId: currentJobId, hidden: isHidden() });
    } else if (msg.type === "rectif:diagnose") {
      if (running) return reply({ error: "un envoi est en cours" });
      diagnose(msg.item).then((r) => reply({ report: r }));
      return true;
    } else if (msg.type === "rectif:start") {
      if (running) return reply({ error: "un envoi est déjà en cours" });
      run(msg.job);
      reply({ started: true });
    } else if (msg.type === "rectif:stop") {
      stopRequested = true;
      reply({ ok: true });
    }
  });
})();
