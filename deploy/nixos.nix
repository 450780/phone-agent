# NixOS module: the same parts as deploy/systemd and deploy/Caddyfile.
# Import it, and set `host` below. The settings and keys stay in /etc/phone-agent.env
# (see env.example), by hand: never in the Nix store, which everybody can read.
{ pkgs, ... }:
let
  host = "my-machine.my-tailnet.ts.net"; # Name of the machine in Tailscale
  code = ../.;
  socket = "/run/phone-agent-api.sock";
  node = "${pkgs.nodejs_24}/bin/node";

  common = {
    User = "phone-agent";
    EnvironmentFile = "/etc/phone-agent.env";
    StateDirectory = "phone-agent";
    StateDirectoryMode = "0700";
    UMask = "0077";

    # Isolation: can only write its own data
    ProtectSystem = "strict";
    ProtectHome = true;
    PrivateTmp = true;
    PrivateDevices = true;
    PrivateUsers = true;
    ProtectProc = "invisible";
    ProcSubset = "pid";
    CapabilityBoundingSet = "";
    NoNewPrivileges = true;
    LockPersonality = true;
    ProtectClock = true;
    ProtectControlGroups = true;
    ProtectHostname = true;
    ProtectKernelLogs = true;
    ProtectKernelModules = true;
    ProtectKernelTunables = true;
    RemoveIPC = true;
    RestrictAddressFamilies = [ "AF_INET" "AF_INET6" "AF_NETLINK" "AF_UNIX" ];
    RestrictNamespaces = true;
    RestrictRealtime = true;
    RestrictSUIDSGID = true;
    SystemCallArchitectures = "native";
    SystemCallErrorNumber = "EPERM";
    SystemCallFilter = [ "@system-service" "~@privileged @resources" ];
    MemoryMax = "256M";
    TasksMax = 32;
  };
in
{
  users.users.phone-agent = {
    isSystemUser = true;
    group = "phone-agent";
  };
  users.groups.phone-agent = { };

  # Only Caddy can open the socket, there is no port. The API starts at the first visit.
  systemd.sockets.phone-agent-api = {
    wantedBy = [ "sockets.target" ];
    listenStreams = [ socket ];
    socketConfig = {
      SocketUser = "caddy";
      SocketMode = "0600";
    };
  };
  systemd.services.phone-agent-api = {
    description = "API of the phone agent";
    environment.DATA_DIR = "/var/lib/phone-agent";
    serviceConfig = common // {
      ExecStart = "${node} ${code}/server/server.mts";
      Restart = "on-failure";
    };
  };
  systemd.services.phone-agent-calls = {
    description = "Scheduled phone calls, call log and notifications";
    wants = [ "network-online.target" ];
    after = [ "network-online.target" ];
    startAt = "*:0/5";
    restartIfChanged = false; # A new configuration must not stop a call being placed
    environment.DATA_DIR = "/var/lib/phone-agent";
    serviceConfig = common // {
      Type = "oneshot";
      ExecStart = "${node} ${code}/server/scheduled-calls.mts";
      TimeoutStartSec = "2min";
    };
  };

  services.tailscale = {
    enable = true;
    permitCertUid = "caddy";
  };
  services.caddy = {
    enable = true;
    # The Caddyfile of this folder, with the right name and the page read from the Nix store
    configFile = pkgs.writeText "Caddyfile" (
      builtins.replaceStrings
        [ "my-machine.my-tailnet.ts.net" "/opt/phone-agent" ]
        [ host "${code}" ]
        (builtins.readFile ./Caddyfile)
    );
  };
}
