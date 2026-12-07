#!/usr/bin/env bash
# Installation du site de téléchargement Rectif sur un VPS Ubuntu/Debian avec nginx.
# Usage : sudo ./install.sh telechargement.mondomaine.fr [email-pour-certbot]
set -euo pipefail
DOMAIN="${1:?Usage : sudo ./install.sh DOMAINE [email]}"
EMAIL="${2:-}"
cd "$(dirname "$0")"
[[ $EUID -eq 0 ]] || { echo "à lancer avec sudo"; exit 1; }

apt-get update -qq
apt-get install -y -qq nginx curl jq coreutils

id rectif &>/dev/null || useradd --system --no-create-home --shell /usr/sbin/nologin --gid www-data rectif
install -d -o rectif -g www-data -m 755 /var/www/rectif /var/www/rectif/releases
install -d -o root -g www-data -m 755 /var/www/rectif/site
install -m 644 www/index.html /var/www/rectif/site/index.html
install -m 755 rectif-sync.sh /usr/local/bin/rectif-sync.sh
install -m 644 rectif-sync.service rectif-sync.timer /etc/systemd/system/

sed "s/__DOMAIN__/$DOMAIN/" nginx-rectif.conf >/etc/nginx/sites-available/rectif
ln -sf /etc/nginx/sites-available/rectif /etc/nginx/sites-enabled/rectif
nginx -t && systemctl reload nginx

systemctl daemon-reload
systemctl enable --now rectif-sync.timer
systemctl start rectif-sync.service || echo "Synchro initiale en échec (aucune release publiée ?) : voir journalctl -u rectif-sync"

if [[ -n "$EMAIL" ]]; then
  apt-get install -y -qq certbot python3-certbot-nginx
  certbot --nginx -d "$DOMAIN" -m "$EMAIL" --agree-tos --redirect -n
fi

echo
echo "OK. Page : http${EMAIL:+s}://$DOMAIN/"
echo "Version en ligne : $(jq -r .version /var/www/rectif/current/manifest.json 2>/dev/null || echo 'aucune pour le moment')"
echo "Forcer une synchro : sudo systemctl start rectif-sync && journalctl -u rectif-sync -n 20"
