#!/usr/bin/env bash
# rectif-sync.sh — recopie la dernière release GitHub de Rectif sur le VPS.
#
# Résultat dans $ROOT (par défaut /var/www/rectif) :
#   releases/v0.1.0/Rectif-Setup.exe, Rectif.msi, Rectif-Apple-Silicon.dmg, Rectif-Intel.dmg,
#                   SHA256SUMS, manifest.json
#   current -> releases/v0.1.0   (bascule atomique une fois tout téléchargé et vérifié)
#
# Sans effet si la version publiée est déjà en place. Garde les $KEEP dernières versions.
set -euo pipefail

REPO="${RECTIF_REPO:-Hazame-hub/rectif}"
ROOT="${RECTIF_ROOT:-/var/www/rectif}"
KEEP="${RECTIF_KEEP:-3}"
API="${RECTIF_API:-https://api.github.com/repos/$REPO/releases/latest}"

log() { echo "[rectif-sync] $*"; }
die() { echo "[rectif-sync] ERREUR: $*" >&2; exit 1; }
for c in curl jq sha256sum; do command -v "$c" >/dev/null || die "commande manquante : $c"; done

auth=()
[[ -n "${GITHUB_TOKEN:-}" ]] && auth=(-H "Authorization: Bearer $GITHUB_TOKEN")

resp="$(curl -sSL "${auth[@]}" -H "Accept: application/vnd.github+json" -w '\n%{http_code}' "$API")" || die "API GitHub injoignable ($API)"
code="${resp##*$'\n'}"; json="${resp%$'\n'*}"
case "$code" in
  200|000) ;;  # 000 : URL file:// (tests)
  404) log "aucune release publiée sur $REPO pour le moment"; exit 0 ;;
  403|429) die "limite de l'API GitHub atteinte (HTTP $code) : réessai au prochain passage, ou définir GITHUB_TOKEN" ;;
  *) die "réponse inattendue de l'API GitHub (HTTP $code)" ;;
esac
tag="$(jq -r '.tag_name // empty' <<<"$json")"
[[ -n "$tag" ]] || die "aucune release publiée sur $REPO"
[[ "$tag" =~ ^[A-Za-z0-9._-]+$ ]] || die "tag inattendu : $tag"

mkdir -p "$ROOT/releases"
if [[ -L "$ROOT/current" && "$(basename "$(readlink "$ROOT/current")")" == "$tag" ]]; then
  log "déjà à jour ($tag)"
  exit 0
fi

# nom de l'asset GitHub -> nom stable sur le VPS
declare -A PATTERN=(
  [windows]='-setup\.exe$'
  [windows_msi]='\.msi$'
  [mac_arm]='(aarch64|arm64).*\.dmg$'
  [mac_intel]='(x64|x86_64|intel).*\.dmg$'
)
declare -A OUTNAME=(
  [windows]='Rectif-Setup.exe'
  [windows_msi]='Rectif.msi'
  [mac_arm]='Rectif-Apple-Silicon.dmg'
  [mac_intel]='Rectif-Intel.dmg'
)

tmp="$ROOT/releases/.tmp-$tag-$$"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp"

files_json='{}'
for key in windows windows_msi mac_arm mac_intel; do
  pattern="${PATTERN[$key]}"; out="${OUTNAME[$key]}"
  url="$(jq -r --arg p "$pattern" '[.assets[] | select(.name | test($p; "i"))][0].browser_download_url // empty' <<<"$json")"
  if [[ -z "$url" ]]; then
    log "pas d'asset pour $key (motif $pattern), ignoré"
    continue
  fi
  log "téléchargement $key : $url"
  curl -fsSL --retry 3 "${auth[@]}" -o "$tmp/$out" "$url" || die "échec du téléchargement de $url"
  size="$(stat -c %s "$tmp/$out")"
  sum="$(sha256sum "$tmp/$out" | cut -d' ' -f1)"
  echo "$sum  $out" >>"$tmp/SHA256SUMS"
  files_json="$(jq --arg k "$key" --arg n "$out" --argjson s "$size" --arg h "$sum" \
    '. + {($k): {name: $n, size: $s, sha256: $h, url: ("/dl/" + $n)}}' <<<"$files_json")"
done

[[ "$(jq 'length' <<<"$files_json")" -gt 0 ]] || die "aucun installeur trouvé dans la release $tag"

jq -n --arg v "$tag" --arg d "$(jq -r '.published_at // empty' <<<"$json")" \
  --arg notes "$(jq -r '.html_url // empty' <<<"$json")" --argjson f "$files_json" \
  '{version: $v, published_at: $d, release_url: $notes, files: $f}' >"$tmp/manifest.json"

chmod 644 "$tmp"/*
rm -rf "$ROOT/releases/$tag"
mv "$tmp" "$ROOT/releases/$tag"
trap - EXIT

# bascule atomique du lien "current"
ln -sfn "releases/$tag" "$ROOT/current.new"
mv -Tf "$ROOT/current.new" "$ROOT/current"
log "version $tag en ligne"

# ménage : on garde les $KEEP plus récentes
ls -1dt "$ROOT"/releases/v* 2>/dev/null | tail -n +$((KEEP + 1)) | xargs -r rm -rf
