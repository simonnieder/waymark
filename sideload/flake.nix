{
  description = "Waymark iPhone sideloading tools";
  inputs.nixpkgs.url = "https://releases.nixos.org/nixpkgs/nixpkgs-27.05pre1136551.81aaf405385a/nixexprs.tar.zst";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
    in {
      packages = nixpkgs.lib.genAttrs systems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          signer = pkgs.rustPlatform.buildRustPackage {
            pname = "waymark-sideload";
            version = "0.1.0";
            src = pkgs.lib.fileset.toSource {
              root = ./.;
              fileset = pkgs.lib.fileset.unions [ ./Cargo.toml ./Cargo.lock ./src ];
            };
            cargoLock.lockFile = ./Cargo.lock;
          };
          refresh = pkgs.writeShellApplication {
            name = "waymark-refresh";
            runtimeInputs = [ signer pkgs.coreutils pkgs.gh pkgs.util-linux ];
            text = builtins.readFile ./refresh.sh;
          };
          anisette = pkgs.writeShellApplication {
            name = "waymark-anisette";
            runtimeInputs = [ pkgs.coreutils pkgs.podman ];
            text = builtins.readFile ./anisette.sh;
          };
          reflector = pkgs.writeShellApplication {
            name = "waymark-reflector";
            runtimeInputs = [ pkgs.coreutils pkgs.podman pkgs.passt ];
            runtimeEnv.WAYMARK_REFLECTOR_CONTEXT = "${./reflector}";
            text = builtins.readFile ./reflector.sh;
          };
        in {
          inherit signer anisette reflector;
          default = pkgs.symlinkJoin {
            name = "waymark-sideload-tools";
            paths = [ signer refresh anisette reflector ];
          };
        });
    };
}
