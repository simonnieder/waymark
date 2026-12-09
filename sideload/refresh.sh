set -euo pipefail
umask 077

export WAYMARK_SIDELOAD_CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}/waymark-sideload"
export WAYMARK_SIDELOAD_STATE="${XDG_STATE_HOME:-$HOME/.local/state}/waymark-sideload"

mode=${1:-}
if [[ $# == 1 && ( "$mode" == --help || "$mode" == -h ) ]]; then
    cat <<'HELP'
Usage: waymark-refresh [--probe | --scheduled]

Download the latest Waymark release and install it on the configured iPhone.
  --probe      Check device pairing and installation services without signing.
  --scheduled  Refresh only when the last successful install is 3 days old.

Read settings from ${XDG_CONFIG_HOME:-$HOME/.config}/waymark-sideload.
Exit 0 on success or a refresh that is not yet due, 1 on failure, 2 on usage errors.
HELP
    exit 0
fi
if [[ $# -gt 1 || ( -n "$mode" && "$mode" != --probe && "$mode" != --scheduled ) ]]; then
    echo "Usage: waymark-refresh [--probe | --scheduled]" >&2
    exit 2
fi
if [[ ! -s "$WAYMARK_SIDELOAD_CONFIG/phone-ip" ]]; then
    echo "Set the iPhone's Tailscale IP in $WAYMARK_SIDELOAD_CONFIG/phone-ip" >&2
    exit 1
fi
export WAYMARK_PHONE_IP
WAYMARK_PHONE_IP=$(cat "$WAYMARK_SIDELOAD_CONFIG/phone-ip")
if [[ "$mode" == --probe ]]; then
    exec waymark-sideload --probe
fi

export WAYMARK_ANISETTE_URL=http://127.0.0.1:46969
if [[ -s "$WAYMARK_SIDELOAD_CONFIG/anisette-url" ]]; then
    WAYMARK_ANISETTE_URL=$(cat "$WAYMARK_SIDELOAD_CONFIG/anisette-url")
fi
case "$WAYMARK_ANISETTE_URL" in
    https://* | http://127.0.0.1:46969) ;;
    *) echo "Set anisette-url to an HTTPS URL or the local service at http://127.0.0.1:46969" >&2; exit 1 ;;
esac
mkdir -p "$WAYMARK_SIDELOAD_STATE"
exec 9>"$WAYMARK_SIDELOAD_STATE/refresh.lock"
flock -n 9 || { echo "Waymark refresh is already running" >&2; exit 1; }

last_success="$WAYMARK_SIDELOAD_STATE/last-success"
if [[ "$mode" == --scheduled && -f "$last_success" ]]; then
    now=$(date +%s)
    installed_at=$(stat -c %Y "$last_success")
    if (( installed_at <= now && now - installed_at < 3 * 24 * 60 * 60 )); then
        exit 0
    fi
fi

pattern='*.ipa'
if [[ -s "$WAYMARK_SIDELOAD_CONFIG/asset-pattern" ]]; then
    pattern=$(cat "$WAYMARK_SIDELOAD_CONFIG/asset-pattern")
fi
work=$(mktemp -d "$WAYMARK_SIDELOAD_STATE/refresh.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
export GH_PROMPT_DISABLED=1
echo "Downloading the latest Waymark release IPA" >&2
gh release download --repo simonnieder/waymark --pattern="$pattern" --dir="$work"
shopt -s nullglob
ipas=("$work"/*.ipa)
if (( ${#ipas[@]} != 1 )); then
    echo "Expected exactly one IPA. Set an exact filename in $WAYMARK_SIDELOAD_CONFIG/asset-pattern" >&2
    exit 1
fi
export TMPDIR="$work"
waymark-sideload "${ipas[0]}"
touch "$last_success"
