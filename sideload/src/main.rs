use idevice::{
    IdeviceError, IdeviceService, RsdService,
    afc::{AfcClient, errors::AfcError},
    installation_proxy::InstallationProxyClient,
    lockdown::LockdownClient,
    pairing_file::PairingFile,
    provider::TcpProvider,
    remote_pairing::{
        RemotePairingClient, RpPairingFile, RpPairingSocket, connect_tls_psk_tunnel_native,
    },
    rsd::RsdHandshake,
    tcp::{adapter::Adapter, handle::AdapterHandle},
};
use isideload::{
    anisette::remote_v3::RemoteV3AnisetteProvider,
    auth::apple_account::{AppleAccount, TwoFactorCallbackResponse},
    dev::{developer_session::DeveloperSession, devices::DevicesApi},
    sideload::{
        SideloaderBuilder,
        builder::MaxCertsBehavior,
        install::{install_app, install_app_rsd},
    },
    util::{
        callbacks::{ExtensionsBehaviorCallbackBox, MaxCertsCallbackBox},
        fs_storage::FsStorage,
    },
};
use rootcause::prelude::*;
use std::{
    env, fs,
    future::Ready,
    io::{self, IsTerminal, Write},
    net::{IpAddr, SocketAddr},
    path::PathBuf,
    time::Duration,
};
use tokio::{net::TcpStream, time::timeout};

#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), Report> {
    let ipa = match env::args_os().skip(1).collect::<Vec<_>>().as_slice() {
        [probe] if probe == "--probe" => None,
        [ipa] => Some(PathBuf::from(ipa)),
        _ => bail!("Usage: waymark-sideload --probe | waymark-sideload FILE.ipa"),
    };
    #[allow(deprecated)]
    rustls::crypto::ring::default_provider()
        .install_default()
        .map_err(|_| report!("Could not initialize TLS"))?;
    isideload::init()?;

    let config = PathBuf::from(env::var("WAYMARK_SIDELOAD_CONFIG")?);
    let addr: IpAddr = env::var("WAYMARK_PHONE_IP")?
        .parse()
        .context("Invalid WAYMARK_PHONE_IP")?;
    let remote_pairing = config.join("phone.rppairing");
    let phone = if remote_pairing.try_exists()? {
        let port = match fs::read_to_string(config.join("remote-pairing-port")) {
            Ok(port) => port
                .trim()
                .parse::<u16>()
                .context("Invalid Remote Pairing port")?,
            Err(err) if err.kind() == io::ErrorKind::NotFound => 49152,
            Err(err) => return Err(report!(err).context("Read remote-pairing-port").into()),
        };
        let addr = SocketAddr::new(addr, port);
        eprintln!("Checking Remote Pairing and installation services on {addr}");
        timeout(Duration::from_secs(30), connect_rsd(addr, remote_pairing))
            .await
            .context("RSD probe timed out. Check Wi-Fi, Tailscale access and the pairing port")??
    } else {
        let pairing = PairingFile::read_from_file(config.join("phone.mobiledevicepairing"))
            .context("Read the classic pairing record or install phone.rppairing")?;
        let phone = TcpProvider {
            addr,
            scope_id: None,
            pairing_file: pairing,
            label: "Waymark".into(),
        };
        eprintln!("Checking paired lockdown, AFC and Installation Proxy on {addr}");
        let udid = timeout(Duration::from_secs(30), check_phone(&phone))
            .await
            .context("iPhone probe timed out. Check Wi-Fi, Tailscale access and Wi-Fi sync")??;
        Phone::Lockdown {
            provider: Box::new(phone),
            udid,
        }
    };
    eprintln!("iPhone accepted the paired connection and both installation services");
    let Some(ipa) = ipa else { return Ok(()) };
    let email = fs::read_to_string(config.join("apple-id")).context("Read apple-id")?;
    let password =
        fs::read_to_string(config.join("apple-password")).context("Read apple-password")?;
    let email = email.trim();
    let password = password.trim_end_matches(['\r', '\n']);
    if email.is_empty() || password.is_empty() {
        bail!("Apple credentials are empty");
    }
    let state = PathBuf::from(env::var("WAYMARK_SIDELOAD_STATE")?);
    let anisette_url = env::var("WAYMARK_ANISETTE_URL")?;
    let anisette = RemoteV3AnisetteProvider::default_provider()?
        .set_url(anisette_url.trim_end_matches('/'))
        .set_storage(Box::new(FsStorage::new(state.join("anisette-client"))));

    eprintln!("Signing in to Apple Developer Services");
    let mut account = AppleAccount::builder(email)
        .anisette_provider(anisette)
        .login(password, |_| async {
            if !io::stdin().is_terminal() {
                eprintln!(
                    "Apple requires a verification code. Run the refresh command interactively."
                );
                return Ok(TwoFactorCallbackResponse::Abort);
            }
            eprint!("Apple verification code (or d to send to trusted devices): ");
            io::stderr().flush()?;
            let mut code = String::new();
            io::stdin().read_line(&mut code)?;
            match code.trim() {
                "d" => Ok(TwoFactorCallbackResponse::SendToDevices),
                code if code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit()) => {
                    Ok(TwoFactorCallbackResponse::SubmitCode(code.into()))
                }
                _ => Ok(TwoFactorCallbackResponse::Abort),
            }
        })
        .await
        .context("Apple sign-in failed")?;
    let session = DeveloperSession::from_account(&mut account).await?;
    let mut signer = SideloaderBuilder::<MaxCertsCallbackBox, ExtensionsBehaviorCallbackBox>::new(
        session,
        email.into(),
    )
    .machine_name("Waymark Sideload".into())
    .max_certs_behavior(MaxCertsBehavior::Error)
    .storage(Box::new(FsStorage::new(state.join("signing"))))
    .build();

    let udid = match &phone {
        Phone::Lockdown { udid, .. } | Phone::Remote { udid, .. } => udid,
    };
    eprintln!("Requesting a provisioning profile and signing Waymark");
    let team = signer.get_team().await?;
    signer
        .get_dev_session()
        .ensure_device_registered(&team, "Waymark iPhone", udid, None)
        .await?;
    let (app, _) = signer
        .sign_app(
            ipa,
            Some(team),
            false,
            None::<fn(f32) -> Ready<()>>,
            None,
            Some(udid),
        )
        .await?;

    // Use a dedicated staging name so a retry can discard its own partial upload.
    let staged = app.with_file_name("WaymarkSideload.app");
    fs::rename(app, &staged).context("Prepare the signed Waymark bundle for upload")?;
    eprintln!("Uploading and installing Waymark");
    match phone {
        Phone::Lockdown { provider, .. } => {
            clear_partial_upload(AfcClient::connect(&*provider).await?).await?;
            install_app(&*provider, &staged, |_| {}).await?;
        }
        Phone::Remote {
            mut adapter,
            mut handshake,
            ..
        } => {
            clear_partial_upload(AfcClient::connect_rsd(&mut adapter, &mut handshake).await?)
                .await?;
            install_app_rsd(&mut adapter, &mut handshake, &staged, |_| {}).await?;
        }
    }
    eprintln!("Waymark installed");
    Ok(())
}

async fn clear_partial_upload(mut afc: AfcClient) -> Result<(), Report> {
    match afc.remove_all("PublicStaging/WaymarkSideload.app").await {
        Ok(()) | Err(IdeviceError::Afc(AfcError::ObjectNotFound)) => Ok(()),
        Err(error) => Err(report!(error)
            .context("Clear the previous Waymark staging upload")
            .into()),
    }
}

async fn check_phone(phone: &TcpProvider) -> Result<String, Report> {
    let mut lockdown = LockdownClient::connect(phone)
        .await
        .context("Could not reach iPhone lockdown on TCP 62078")?;
    lockdown
        .start_session(&phone.pairing_file)
        .await
        .context("iPhone rejected the lockdown session. Check the pairing record")?;
    let udid = lockdown
        .get_value(Some("UniqueDeviceID"), None)
        .await?
        .as_string()
        .ok_or_else(|| report!("Lockdown did not return a device UDID"))?
        .to_owned();
    drop(lockdown);

    AfcClient::connect(phone)
        .await
        .context("Could not open AFC on the iPhone")?;
    InstallationProxyClient::connect(phone)
        .await
        .context("Could not open Installation Proxy on the iPhone")?;
    Ok(udid)
}

enum Phone {
    Lockdown {
        provider: Box<TcpProvider>,
        udid: String,
    },
    Remote {
        adapter: AdapterHandle,
        handshake: RsdHandshake,
        udid: String,
    },
}

async fn connect_rsd(addr: SocketAddr, record: PathBuf) -> Result<Phone, Report> {
    let mut pairing = RpPairingFile::read_from_file(record)
        .await
        .context("Read the Remote Pairing record")?;
    let socket = TcpStream::connect(addr)
        .await
        .context("Could not reach the iPhone Remote Pairing port")?;
    let mut client = RemotePairingClient::new(RpPairingSocket::new(socket), "Waymark");
    client
        .attempt_pair_verify()
        .await
        .context("Remote Pairing handshake failed")?;
    client
        .validate_pairing(&mut pairing)
        .await
        .context("iPhone rejected the Remote Pairing record")?;
    let port = client
        .create_tcp_listener()
        .await
        .context("iPhone failed to open the RSD tunnel listener")?;
    let tunnel_socket = TcpStream::connect((addr.ip(), port))
        .await
        .context("Could not reach the negotiated RSD tunnel port")?;
    let tunnel = connect_tls_psk_tunnel_native(tunnel_socket, client.encryption_key())
        .await
        .context("Could not open the RSD tunnel")?;
    let client_ip: IpAddr = tunnel.info.client_address.parse()?;
    let server_ip: IpAddr = tunnel.info.server_address.parse()?;
    let rsd_port = tunnel.info.server_rsd_port;
    let mss = (tunnel.info.mtu as usize).min(8192).saturating_sub(60);
    if mss == 0 {
        bail!("Invalid iPhone tunnel MTU");
    }
    let mut adapter = Adapter::new(Box::new(tunnel.into_inner()), client_ip, server_ip);
    adapter.set_mss(mss);
    let mut adapter = adapter.to_async_handle();
    let mut handshake = RsdHandshake::new(adapter.connect(rsd_port).await?).await?;
    let udid = handshake
        .properties
        .get("UniqueDeviceID")
        .and_then(|value| value.as_string())
        .ok_or_else(|| report!("RSD did not return a device UDID"))?
        .to_owned();
    AfcClient::connect_rsd(&mut adapter, &mut handshake)
        .await
        .context("Could not open AFC over RSD")?;
    InstallationProxyClient::connect_rsd(&mut adapter, &mut handshake)
        .await
        .context("Could not open Installation Proxy over RSD")?;
    Ok(Phone::Remote {
        adapter,
        handshake,
        udid,
    })
}
