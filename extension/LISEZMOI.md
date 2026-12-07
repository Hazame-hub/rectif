# Rectif Envoi — extension Chrome / Edge

Envoie chaque facture PDF d'un dossier dans un e-mail séparé, depuis **Outlook sur le web**
(nouvel Outlook ou outlook.office.com). Rien à configurer côté Microsoft : l'extension utilise
la session Outlook déjà ouverte dans le navigateur.

## Installation (une fois)

1. Décompresser `rectif-envoi.zip` dans un dossier qui ne bougera plus (ex. `Documents\rectif-envoi`).
2. Ouvrir `edge://extensions` (Edge) ou `chrome://extensions` (Chrome).
3. Activer **Mode développeur** (interrupteur, en bas à gauche dans Edge, en haut à droite dans Chrome).
4. Cliquer **Charger l'extension non empaquetée** et choisir le dossier `rectif-envoi`.
5. Épingler l'icône (pièce de puzzle → épingle à côté de « Rectif Envoi »).

Si le bouton « Charger l'extension non empaquetée » est grisé, l'entreprise bloque les extensions
non approuvées : il faut demander à l'informatique de l'autoriser.

## Utilisation

1. Ouvrir Outlook sur le web dans le navigateur et se connecter (boîte de réception affichée).
2. Cliquer sur l'icône **Rectif Envoi** : la page d'envoi s'ouvre.
3. **Vérifier** : ouvre un message vide, contrôle que tout est trouvé, puis le supprime (rien n'est envoyé).
4. Choisir le dossier des factures, saisir le destinataire. Objet par défaut : `{nom}` (nom du fichier sans .pdf).
5. **Envoyer un test** : les 3 premières factures partent vers votre adresse.
6. **Envoyer toutes les factures** → taper `ENVOYER`. L'envoi se déroule dans l'onglet Outlook,
   avec un bandeau de suivi et un bouton « Arrêter ».

## Sécurités

- Aucun e-mail ne part sans sa pièce jointe : si la facture n'apparaît pas dans le message,
  le brouillon est supprimé et l'erreur est notée.
- Journal : une facture envoyée à une adresse ne repart jamais vers cette adresse
  (même nom + même taille). Relancer après un arrêt n'envoie que le reste.
- Pause automatique après 3 erreurs de suite.
- Journal téléchargeable en CSV.

## Si Outlook change

Les repères (libellés des boutons) sont dans `selectors.js`, en français et en anglais.
Si « Vérifier » affiche une croix rouge, c'est ce fichier qu'il faut ajuster.
