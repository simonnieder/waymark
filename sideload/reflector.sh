set -euo pipefail
umask 077
export PATH="/run/wrappers/bin:$PATH"

config="${XDG_CONFIG_HOME:-$HOME/.config}/waymark-sideload"
state="${XDG_STATE_HOME:-$HOME/.local/state}/waymark-sideload"
podman_cmd=(podman --storage-driver=vfs --root "$state/containers" --runroot "$XDG_RUNTIME_DIR/waymark-sideload-containers")
image=localhost/waymark-sidestore-reflector:94cf7c1

if [[ "${1:-}" == --build ]]; then
    exec "${podman_cmd[@]}" build --tag "$image" "$WAYMARK_REFLECTOR_CONTEXT"
fi

mkdir -p "$state/reflector"
if [[ ! -s "$config/phone-ip" || ! -f "$config/tailscale-auth-key" ]]; then
    echo "Create phone-ip and tailscale-auth-key in $config" >&2
    exit 1
fi

exec "${podman_cmd[@]}" run --rm --replace --name waymark-sidestore-reflector \
    --network pasta --publish 41642:41642/udp --cap-add=NET_ADMIN \
    --device /dev/net/tun --sysctl net.ipv4.ip_forward=1 \
    --volume "$state/reflector:/var/lib/tailscale" \
    --volume "$config/tailscale-auth-key:/tailscale-auth-key:ro" \
    --env "PHONE_IP=$(cat "$config/phone-ip")" \
    --env TS_AUTHKEY=file:/tailscale-auth-key --env TS_AUTH_ONCE=true \
    --env TS_HOSTNAME=waymark-sidestore --env TS_STATE_DIR=/var/lib/tailscale \
    --env TS_USERSPACE=false --env TS_EXTRA_ARGS=--snat-subnet-routes=false \
    --env TS_DEBUG_FIREWALL_MODE=nftables \
    --env TS_TAILSCALED_EXTRA_ARGS=--port=41642 \
    "$image"
