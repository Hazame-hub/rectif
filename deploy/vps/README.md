# Page de téléchargement Rectif sur un VPS

Une page qui propose automatiquement la bonne version (Windows, Mac Apple Silicon, Mac Intel),
servie par nginx, avec une synchro qui recopie chaque nouvelle release GitHub sur le VPS.

```
GitHub Release ──(toutes les 15 min, rectif-sync.timer)──► /var/www/rectif/releases/vX.Y.Z/
                                                           /var/www/rectif/current ──► dernière version
nginx : /            → page de téléchargement (détection du système)
        /dl/…        → fichiers de la version en ligne + manifest.json + SHA256SUMS
        /windows /mac /mac-intel → liens directs stables
        /latest      → redirection selon le navigateur (Windows ou Mac Apple Silicon)
```

## Installation (Ubuntu / Debian)

1. Faire pointer un sous-domaine vers le VPS (enregistrement DNS A, ex. `rectif.mondomaine.fr`).
2. Copier ce dossier sur le VPS puis :

```bash
sudo ./install.sh rectif.mondomaine.fr ton@email.fr   # l'email active HTTPS via Let's Encrypt
```

Sans email, le site est servi en HTTP seulement (à éviter pour des téléchargements).

Le script installe nginx, curl et jq, crée l'utilisateur système `rectif`, le site nginx,
et active `rectif-sync.timer`.

## Publier une nouvelle version

Sur GitHub : **Releases → Draft a new release → Choose a tag** → saisir `v0.1.0` → *Create new tag* →
**Publish release**. Le workflow se lance sur le tag, compile et attache les installeurs à la release
(~15 min). Le VPS les récupère au passage suivant du timer (≤ 15 min), ou tout de suite :

```bash
sudo systemctl start rectif-sync && journalctl -u rectif-sync -n 20
```

Les noms de fichiers sur le VPS ne changent jamais d'une version à l'autre
(`Rectif-Setup.exe`, `Rectif-Apple-Silicon.dmg`, `Rectif-Intel.dmg`, `Rectif.msi`) :
les liens directs restent valables. La bascule vers la nouvelle version est atomique,
après téléchargement et calcul des empreintes ; les 3 dernières versions sont conservées.

## Détection du système

| Visiteur | Proposition |
|---|---|
| Windows | `Rectif-Setup.exe` |
| Mac + Chrome / Edge | architecture réelle (Apple Silicon ou Intel) |
| Mac + Safari / Firefox | Apple Silicon par défaut + lien « Mac Intel ? » (le navigateur ne donne pas l'info de façon fiable) |
| Mobile | invite à ouvrir la page sur un ordinateur |
| Linux / autre | liste de toutes les versions |

## Options

`/etc/rectif-sync.env` (facultatif) :

```
GITHUB_TOKEN=ghp_...        # seulement si le dépôt redevient privé ou en cas de limite d'API
```

Variables du script : `RECTIF_REPO` (défaut `Hazame-hub/rectif`), `RECTIF_ROOT` (`/var/www/rectif`),
`RECTIF_KEEP` (3).
