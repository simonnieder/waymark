set -euo pipefail
umask 077
export PATH="/run/wrappers/bin:$PATH"

state="${XDG_STATE_HOME:-$HOME/.local/state}/waymark-sideload"
mkdir -p "$state/anisette-server"
exec podman --storage-driver=vfs --root "$state/containers" --runroot "$XDG_RUNTIME_DIR/waymark-sideload-containers" run \
    --rm --replace --name waymark-anisette --userns=keep-id --cap-drop=all \
    --network host --volume "$state/anisette-server:/data" \
    docker.io/dadoum/anisette-v3-server@sha256:270729f9d47c46d6309e7458655ae8a0ac19409042ecafaaf11a80a71fa1e8dc \
    --host 127.0.0.1 --port 46969 --adi-path /data
