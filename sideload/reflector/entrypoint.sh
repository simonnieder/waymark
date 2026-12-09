set -eu

/sidestore-vpn &
reflector=$!
/usr/local/bin/containerboot &
tailscale_boot=$!
trap 'kill "$reflector" "$tailscale_boot" 2>/dev/null || true' EXIT
trap 'exit 0' TERM INT

for i in $(seq 1 90); do
    if node_ip=$(tailscale --socket=/tmp/tailscaled.sock ip -4 2>/dev/null); then
        break
    fi
    sleep 1
done
: "${node_ip:?Tailscale did not get an IP. Check the auth key and tailnet approval.}"

# Keep the iPhone's source address so the reflected packet returns to it.
iptables-nft -t nat -A PREROUTING -i tailscale0 -s "$PHONE_IP" -d "$node_ip" -p tcp \
    -j DNAT --to-destination 10.7.0.1
iptables-nft -t nat -A POSTROUTING -o tailscale0 -s 10.7.0.1 -d "$PHONE_IP" -p tcp \
    -j SNAT --to-source "$node_ip"
echo "SideStore Remote Endpoint IP $node_ip"

while kill -0 "$reflector" "$tailscale_boot" 2>/dev/null; do
    sleep 5
done
exit 1
