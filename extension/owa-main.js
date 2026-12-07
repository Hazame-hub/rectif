// Exécuté dans la page Outlook elle-même (monde « MAIN »).
// Quand Rectif demande une pièce jointe, Outlook veut ouvrir la fenêtre « Ouvrir un fichier » de Windows.
// On garde à la place le champ fichier dans la page, pour que Rectif y dépose la facture.
(() => {
  if (window.__rectifFileHook) return;
  window.__rectifFileHook = true;
  const orig = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    if (this.type === "file" && document.documentElement.dataset.rectifCapture === "1") {
      this.setAttribute("data-rectif-captured", "1");
      if (!this.isConnected) {
        this.style.display = "none";
        document.body.appendChild(this);
      }
      return;
    }
    return orig.call(this);
  };
})();
