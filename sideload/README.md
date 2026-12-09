# Waymark iPhone sideloading

Keep Tailscale connected. The Linux timer can refresh Waymark if the phone accepts a paired connection over its Tailscale IP. Run `waymark-refresh --probe` while the iPhone is on Wi-Fi. If the probe fails, use SideStore in Remote Endpoint mode with the included reflector. SideStore signs on the phone and Shortcuts can schedule the refresh. Both routes require an initial installation and a test on the actual iPhone.

## Install the tools on dev

From the checkout on the `sideload` branch:

```sh
nix build "git+file://$PWD?dir=sideload" --out-link "$HOME/.local/share/waymark-sideload"
tools="$HOME/.local/share/waymark-sideload/bin"
cfg="${XDG_CONFIG_HOME:-$HOME/.config}/waymark-sideload"
units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
install -d -m 700 "$cfg" "$units"
install -m 644 sideload/systemd/*.service sideload/systemd/*.timer "$units/"
systemctl --user daemon-reload
```

Open Tailscale on the iPhone, copy its `100.x.y.z` address, and put that address on one line in `$cfg/phone-ip`. Keep pairing records and credentials in `$cfg` with mode 600. Signing keys, anisette identities, and container state go under `${XDG_STATE_HOME:-$HOME/.local/state}/waymark-sideload`. The user manager needs [lingering](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html) if it should run with no login session.

## Option A. Sign and install from dev

1. Plug the unlocked iPhone into your **laptop** once by USB and accept Trust. On recent iOS, export an **RPPairing-only** file from [idevice_pair](https://github.com/jkcoxson/idevice_pair) or [iloader](https://iloader.app/). Copy it to dev as `$cfg/phone.rppairing` with `scp`, then use `chmod 600 "$cfg/phone.rppairing"` on dev. For a classic pairing record, select Lockdown in iloader, enable Finder/Apple Devices Wi-Fi sync when available, and copy it as `$cfg/phone.mobiledevicepairing`. The classic option is intended for older iOS releases. An existing valid pairing record can be reused. USB access to dev is unnecessary. [Apple Wi-Fi sync](https://support.apple.com/en-us/102471) · [Pairing formats](https://docs.sidestore.io/docs/advanced/pairing-file)
2. Unplug the phone, connect it to Wi-Fi and leave Tailscale on. Run `"$tools/waymark-refresh" --probe` on dev. With Remote Pairing the default TCP port is 49152. If it changed, get the iPhone's IPv4 port from SideStore's Bonjour discovery for `_remotepairing._tcp` or from a device on the same Wi-Fi and put it in `$cfg/remote-pairing-port`. The phone must also accept the second, negotiated tunnel port. Classic pairing instead starts on 62078 and queries lockdown for the two service ports. If the probe fails on Tailscale but succeeds against the Wi-Fi address from a machine on the same LAN, use Option B.
3. Put your free Apple Account email in `$cfg/apple-id` and password in `$cfg/apple-password`, one value per file. Use an editor with a private umask and mode 600, without putting the password in the shell command. Start the optional local anisette server and check it.

   ```sh
   systemctl --user enable --now waymark-anisette.service
   curl --fail http://127.0.0.1:46969/v3/client_info
   ```

   The rootless container needs working Podman user namespaces. If Apple rejects the local server's Linux-generated anisette, an alternative is to put `https://mac-ani.jkcoxson.com` or another trusted HTTPS v3 endpoint in `$cfg/anisette-url`. The signer sends anisette provisioning traffic to that endpoint and sends Apple sign-in traffic to Apple. A responding `/v3/client_info` only checks server health. [Late-2026 login reports](https://github.com/SideStore/SideStore/issues/1761) · [Current SideStore server list](https://github.com/SideStore/anisette-servers/blob/main/servers.json)
4. Run `"$tools/waymark-refresh"` interactively and enter Apple's verification code if prompted. Turn on Developer Mode on the phone when iOS asks. After Waymark opens, run again with the phone locked and on Wi-Fi to confirm it can refresh in the state it will usually be in. The signer reuses its own developer certificate and bundle identity on subsequent runs. If you have existing installations signed by SideStore or another tool, verify the bundle ID and team before switching installers.
5. Enable the timer after an interactive install succeeds.

   ```sh
   systemctl --user enable --now waymark-refresh.timer
   systemctl --user list-timers waymark-refresh.timer
   journalctl --user -u waymark-refresh.service -u waymark-anisette.service -n 50
   ```

The timer checks at 06:00 and 18:00 local time, plus up to 15 minutes of jitter. It refreshes once the last successful install is three days old and retries on later runs if the phone is unavailable. An interactive run always refreshes. If Apple asks for 2FA during a scheduled run, the journal asks for an interactive run. A free profile lasts seven days. The account and phone limits still apply. The signer stops if it cannot create a certificate within Apple's limit.

The downloader uses the latest published release of the public `simonnieder/waymark` repository and expects one IPA. Set `$cfg/asset-pattern` to the exact unsigned asset filename if releases contain multiple IPAs. An iOS beta or prerelease asset must be promoted to a published, non-prerelease release for this timer.

## Option B. SideStore with Tailscale

1. Install a recent standalone SideStore build with **Connection Config → Use Local VPN** available. The documented setup uses a one-time USB connection to a laptop and an RPPairing file imported into SideStore. If SideStore is already installed with a valid record, reuse it. On iOS 27 and later, SideInstaller documents a phone-only installation and pairing flow. This flow has its own device prerequisites and has not been tested for Waymark. [SideStore install](https://docs.sidestore.io/docs/installation/install) · [SideInstaller setup](https://sideinstaller.net/help.html)
2. Make a one-off Tailscale auth key for a separate, persistent node. Save it as `$cfg/tailscale-auth-key` with mode 600. If you use custom tailnet grants, permit the iPhone to reach that node on TCP, including the negotiated RSD ports. The container reflects connections only from `$cfg/phone-ip`.

   ```sh
   "$tools/waymark-reflector" --build
   systemctl --user enable --now waymark-reflector.service
   journalctl --user -u waymark-reflector.service -n 30
   ```

   Use the IPv4 printed after `SideStore Remote Endpoint IP`. This is a separate Tailscale node with state in the container. The reflector creates its TUN and nftables rules in its own network namespace. If auth requires approval, approve the new node in the Tailscale admin console. Once the node is enrolled, you can empty the auth-key file. Keep the empty file for the bind mount.
3. On the iPhone, keep Tailscale connected and join Wi-Fi. In **SideStore → Settings → Connection Config**, turn **Use Local VPN** off, enter the reflector node IP as **Device IP**, leave **RemotePair Port** empty, and confirm. Check **Settings → Health Check**. If discovery is slow, increase **Device (TCP) Probe Timeout** to 2000 ms. [Reflector setup and tested SideStore version](https://github.com/shiqi917/sidestore-vpn-tailscale/tree/94cf7c15d37cec8ee3709464894c2225c58e17b0#setup)
4. Sign in to SideStore and import the Waymark source JSON when published, or download the unsigned IPA from GitHub Releases and use **My Apps → +**. Refresh SideStore and Waymark once manually. In Shortcuts, create a **Time of Day** personal automation for a time the iPhone is usually on Wi-Fi. Set **Run Immediately** and add SideStore's **Refresh All Apps** action. Test it once with the screen locked. Source updates and signature refresh are separate operations in SideStore. Use SideStore's update UI when a new release is available.

SideStore itself consumes one of the phone's three free app slots. Keep both SideStore and Waymark refreshed. This path keeps Apple credentials and the pairing file on the iPhone. The server needs only the auth key used to enroll the reflector, plus its Tailscale state.

## Transport findings

| Approach | Evidence and limits |
| --- | --- |
| Direct classic Wi-Fi | `idevice` and `pymobiledevice3 --mobdev2-host` can bypass Bonjour and usbmuxd by dialing TCP 62078. An open socket alone proves little. The probe verifies the pairing record and dials the ports for AFC and Installation Proxy. netmuxd discovers devices on the LAN and documents iOS dropping connections from other subnets without source NAT. Bridging mDNS only solves discovery. JitterbugPair exports a classic record and does not provide routing. [idevice provider](https://github.com/jkcoxson/idevice/blob/49e95846aede47a819177fcd51fcfbf92f1087a1/idevice/src/provider.rs) · [netmuxd](https://github.com/jkcoxson/netmuxd#network-devices-on-another-subnet) · [Jitterbug](https://github.com/osy/Jitterbug) |
| Direct Remote Pairing | Remote Pairing verifies a different record, then asks the phone to listen on a second TCP port for a TLS-PSK tunnel. RSD inside that tunnel advertises AFC and Installation Proxy. `pymobiledevice3 --remotepairing-host HOST:PORT` supports a known endpoint. Neither it nor idevice changes which interfaces the phone accepts. iOS 26.4-era failures with classic records are why the direct installer also supports RSD. Access to these ports on this iPhone's Tailscale address is still unverified. [pymobiledevice3](https://doronz88.github.io/pymobiledevice3/guides/ios17-tunnels/) · [idevice tunnel source](https://github.com/jkcoxson/idevice/blob/49e95846aede47a819177fcd51fcfbf92f1087a1/ffi/src/tunnel_provider.rs) · [iOS 26.4 pairing reports](https://github.com/FrizzleM/SideInstaller/blob/main/CHANGELOG.md) |
| SideStore with reflector | Legacy minimuxer expected a loopback VPN, and em_proxy's WireGuard server needs a compatible tunnel peer. Current SideStore has an explicit Remote Endpoint setting. The tested reflector makes the iPhone's SideStore client talk back to its own install services through a second tailnet node. Its author verified on Wi-Fi with SideStore 0.7.0 in LiveContainer and reported closed ports on cellular. This checkout uses the same packet reflector with a phone-specific NAT rule. [minimuxer](https://github.com/SideStore/minimuxer) · [em_proxy](https://github.com/SideStore/em_proxy) · [SideStore connection config](https://github.com/SideStore/SideStore/blob/613382511840fe3a8bcbb604eeb16edee492ce8e/SideStore/Views/Settings/Advanced/Connection/ConnectionConfigView.swift) · [Reflector test and design](https://github.com/shiqi917/sidestore-vpn-tailscale/tree/94cf7c15d37cec8ee3709464894c2225c58e17b0) |
| Shortcuts with VPN switching | If using LocalDevVPN or StosVPN, a shortcut can switch VPNs, refresh, then reconnect Tailscale. Waymark's server is unreachable during that interval and a failed shortcut can leave the wrong VPN active. Remote Endpoint avoids that switch. [Example automation](https://www.reddit.com/r/shortcuts/comments/1q2ny68/sidestore_refresh_shortcut_updated_2026/) |

The Linux signer reuses the same `isideload` library as iloader for Apple login, provisioning and code signing. AltServer-Linux's network support also needs a reachable paired iPhone and its original build expects older anisette, while the 26 fork reports Wi-Fi via netmuxd. PlumeImpactor ships a GUI and its `plumesign` command is unfinished in the reviewed source. Sideloader is a reference for Apple's APIs, and zsign signs with existing key and profile files. Neither by itself gets a new seven-day profile. [isideload](https://github.com/nab138/isideload) · [AltServer-Linux](https://github.com/NyaMisty/AltServer-Linux/releases) · [AltServer-Linux-26](https://github.com/hroy123/AltServer-Linux-26) · [plumesign](https://github.com/Samadaeus/plumeimpactor/blob/main/apps/plumesign/src/main.rs) · [Sideloader](https://github.com/Dadoum/Sideloader) · [zsign](https://github.com/zhlynn/zsign) · [anisette-v3-server](https://github.com/Dadoum/anisette-v3-server)
