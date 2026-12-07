// Repères dans Outlook sur le web (OWA).
// Si Microsoft change un libellé, c'est ce fichier qu'il faut ajuster.
// Chaque élément est cherché d'abord par sélecteur CSS, puis par libellé (aria-label, title ou texte),
// en français et en anglais. Les libellés sont des expressions régulières, insensibles à la casse.
// eslint-disable-next-line no-unused-vars
var RECTIF_OWA = {
  newMail: {
    css: ['button[aria-label="New mail"]', 'button[aria-label="Nouveau message"]', 'button[aria-label="Nouveau courrier"]'],
    labels: [/^new (mail|message|email)$/i, /^nouveau (message|courrier|mail|e-mail)$/i],
    roles: ["button", "menuitem"],
  },
  to: {
    css: ['div[role="textbox"][aria-label="To"]', 'div[role="textbox"][aria-label="À"]', 'div[role="textbox"][aria-label="A"]'],
    labels: [/^to$/i, /^à$/i, /^a$/i, /^destinataires?$/i],
    roles: ["textbox", "combobox"],
  },
  subject: {
    css: ['input[aria-label="Add a subject"]', 'input[aria-label="Ajouter un objet"]', 'input[aria-label="Subject"]', 'input[aria-label="Objet"]'],
    labels: [/^add a subject$/i, /^ajouter un objet$/i, /^subject$/i, /^objet$/i],
    roles: ["textbox"],
    tags: ["INPUT"],
  },
  body: {
    css: ['div[role="textbox"][aria-label^="Message body"]', 'div[role="textbox"][aria-label^="Corps du message"]'],
    labels: [/^message body/i, /^corps du message/i],
    roles: ["textbox"],
  },
  attach: {
    css: ['button[aria-label="Attach file"]', 'button[aria-label="Joindre un fichier"]', 'button[aria-label="Insert attachment"]'],
    labels: [/^attach( file)?$/i, /^joindre( un fichier)?$/i, /^insert attachment$/i, /^insérer une pièce jointe$/i],
    roles: ["button", "menuitem"],
  },
  browseComputer: {
    css: [],
    labels: [/browse this computer/i, /parcourir cet ordinateur/i, /^upload from this device/i, /charger depuis cet appareil/i],
    roles: ["menuitem", "button", "option"],
  },
  send: {
    css: ['button[aria-label="Send"]', 'button[aria-label="Envoyer"]', 'button[title^="Send"]', 'button[title^="Envoyer"]'],
    labels: [/^send$/i, /^envoyer$/i],
    roles: ["button"],
  },
  // boutons de confirmation éventuels après « Envoyer » (« Envoyer quand même », « OK »)
  confirmSend: {
    css: [],
    labels: [/^send( anyway)?$/i, /^envoyer( quand même)?$/i, /^ok$/i],
    roles: ["button"],
  },
  discard: {
    css: ['button[aria-label="Discard"]', 'button[aria-label="Ignorer"]'],
    labels: [/^discard$/i, /^ignorer$/i, /^supprimer le brouillon$/i],
    roles: ["button"],
  },
  confirmDiscard: {
    css: [],
    labels: [/^(ok|discard|ignorer|supprimer)$/i],
    roles: ["button"],
  },
};
