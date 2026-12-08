// Un clic sur l'icône de l'extension ouvre (ou ramène) la page d'envoi.
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL("app.html");
  const [tab] = await chrome.tabs.query({ url });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
});

// Minuterie fiable pour l'onglet Outlook : un onglet en arrière-plan voit ses propres minuteries
// ralenties par le navigateur (jusqu'à une par minute), pas le service de l'extension.
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "rectif:sleep") {
    setTimeout(() => reply(true), Math.min(Math.max(0, msg.ms | 0), 60000));
    return true;
  }
});
