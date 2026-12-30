#!/bin/bash
# Komplette Ersteinrichtung der BeeTown-App - funktioniert sowohl auf einem
# frisch installierten Raspberry Pi OS Lite (Core) als auch auf einem
# normalen Debian-/Linux-Server. Erkennt automatisch, was zutrifft:
#
# - Raspberry Pi: zusaetzlich WLAN-Modul vorbereiten, Boot-Bildschirm
#   (/etc/issue), Hostname auf "beetown" setzen (nur falls noch der
#   Pi-Standard "raspberrypi" gilt) und am Ende neu starten.
# - Normaler Linux-Server: WLAN/Hostname/Boot-Bildschirm/Neustart werden
#   uebersprungen - Hostname und WLAN-Konfiguration eines bestehenden
#   Servers bleiben unangetastet.
#
# In beiden Faellen werden eingerichtet: die BeeTown-App selbst
# (/opt/imkerei, Port 8080, faellt auf einen Ausweich-Port aus, falls 8080
# schon belegt ist), das Setup-Portal mit Backup- und Update-Funktion
# (Port 80, faellt auf einen Ausweich-Port aus, falls 80 schon belegt ist)
# sowie die taeglichen Backup-/Update-Check-Timer.
#
# Nutzung:
#   1. Diesen kompletten "setup"-Ordner auf die Zielmaschine kopieren
#      (FTP/SFTP oder direkt per Konsole von GitHub laden, siehe README),
#      z. B. nach /opt/setup.
#   2. sudo bash /opt/setup/install.sh
#
# Mehrfach ausfuehrbar (idempotent) - z. B. nach einem Datei-Update einfach
# erneut laufen lassen.
#
# WICHTIG (an KI-Assistenten wie Claude UND Menschen): das gemeinsame
# Setup-Portal (WLAN/Backup/Update/Hilfe fuer alle registrierten Apps)
# ist NICHT mehr Teil dieses Repos - es ist das eigenstaendige GitHub-Repo
# "Chrischn73/setup-portal" (lokal: /media/SSD/Sichern/claude/setup-portal/).
# Dieses Skript hier laedt es nur bei Bedarf per Bootstrap herunter (siehe
# Abschnitt "Gemeinsames Setup-Portal sicherstellen" weiter unten) -
# Aenderungen am Portal-Code gehoeren dort hin, nicht hierher.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
    echo "Bitte mit sudo ausfuehren: sudo bash $0"
    exit 1
fi

# ---------------------------------------------------------------------------
# Raspberry Pi vs. normaler Linux-Server: steuert WLAN-Vorbereitung,
# Boot-Bildschirm, Hostname-Aenderung und den Neustart am Ende. Backup,
# Update und die App selbst laufen in beiden Faellen identisch.
IS_PI=0
if grep -qi "raspberry pi" /proc/device-tree/model 2>/dev/null; then
    IS_PI=1
fi
if [ "$IS_PI" -eq 1 ]; then
    echo "Erkannt: Raspberry Pi - volle Einrichtung inkl. WLAN, Hostname, Boot-Bildschirm."
else
    echo "Erkannt: kein Raspberry Pi - richte BeeTown als Linux-Server ein (ohne WLAN/Hostname/Neustart)."
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# server.py/static gibt es in zwei gueltigen Layouts, je nach Kopiermethode:
#   1. Kompletter Projekt-Ordner uebertragen (z. B. Option A per Git-Tarball)
#      -> server.py/static liegen eine Ebene ueber setup/ (PROJECT_DIR).
#   2. Nur der setup/-Ordner alleine uebertragen, mit aufgeloesten Symlinks
#      (z. B. per "cp -rL setup/ /opt/setup", siehe docs/raspberry-pi.md)
#      -> server.py/static liegen direkt IN setup/ (SCRIPT_DIR).
# Im Repo selbst sind setup/server.py und setup/static nur bequeme relative
# Symlinks auf PROJECT_DIR fuer die lokale Entwicklung - beim Uebertragen
# auf einen Pi wird bevorzugt PROJECT_DIR verwendet (Layout 1), aber auf
# SCRIPT_DIR zurueckgefallen (Layout 2), falls PROJECT_DIR nichts hat.
# Bewusst NICHT blind ueber die Symlinks in setup/ gehen: manche
# Kopiermethoden (SFTP-GUI-Tools, ZIP-Download, Windows ohne Symlink-
# Unterstuetzung in Git) uebertragen Symlinks nicht zuverlaessig, was den
# kompletten Ordner sonst als "server.py fehlt" abbrechen liesse, obwohl
# die eigentliche Datei (in einem der beiden Layouts) tatsaechlich da ist.
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
if [ -e "$PROJECT_DIR/server.py" ] && [ -e "$PROJECT_DIR/static" ]; then
    APP_SRC_DIR="$PROJECT_DIR"
elif [ -e "$SCRIPT_DIR/server.py" ] && [ -e "$SCRIPT_DIR/static" ]; then
    APP_SRC_DIR="$SCRIPT_DIR"
else
    echo "FEHLER: server.py/static weder in $PROJECT_DIR noch in $SCRIPT_DIR gefunden."
    echo "Wurde entweder der komplette Projekt-Ordner ODER der setup/-Ordner mit"
    echo "aufgeloesten Symlinks (cp -rL) uebertragen?"
    exit 1
fi
OWNER="${SUDO_USER:-}"
# Hauptgruppe des Benutzers - heisst nicht immer wie er selbst (z. B. "users").
OWNER_GROUP=""
if [ -n "$OWNER" ]; then OWNER_GROUP="$(id -gn "$OWNER")"; fi
NEW_HOSTNAME="beetown"
DEFAULT_PI_HOSTNAME="raspberrypi"

log() { echo; echo "==> $*"; }

# ---------------------------------------------------------------------------
log "Pruefe benoetigte Dateien in $APP_SRC_DIR bzw. $SCRIPT_DIR"
for f in imkerei.service \
         imkerei-backup.sh imkerei-backup-rotate.py imkerei-backup-fingerprint.py imkerei-backup.service imkerei-backup.timer \
         imkerei-update-check.service imkerei-update-check.timer \
         imkerei-systemneustart.service imkerei-systemneustart.timer imkerei-systemneustart.py; do
    if [ ! -e "$SCRIPT_DIR/$f" ]; then
        echo "FEHLER: $SCRIPT_DIR/$f fehlt. Wurde der komplette setup-Ordner uebertragen?"
        exit 1
    fi
done

# ---------------------------------------------------------------------------
export DEBIAN_FRONTEND=noninteractive

# Alle apt-get-Aufrufe in diesem Skript warten bis zu 10 Min. auf die dpkg-Sperre,
# statt sofort mit "Could not get lock" abzubrechen (set -e!): auf einem Pi
# laeuft taeglich apt-daily-upgrade (unattended-upgrades) und kann die Sperre
# gerade halten, wenn ein Komplett-Lauf dieses Skripts startet.
# confdef/confold: Hat der Betreiber eine Konfigurationsdatei angepasst, fuer
# die ein Paket eine neue Fassung mitbringt, behaelt dpkg die vorhandene, statt
# nachzufragen. Ohne Terminal (Lauf aus dem Setup-Portal) wuerde die Frage mit
# "EOF on stdin at conffile prompt" scheitern und set -e den Lauf abbrechen.
apt-get() { command apt-get -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"; }

log "Warte auf Internetverbindung"
# Ohne curl (minimales Debian, Dateien per SFTP kopiert) wuerde die Schleife
# unten endlos "Kein Internet" melden, obwohl das Netz laengst da ist.
if ! curl --version >/dev/null 2>&1; then
    echo "curl fehlt - wird zuerst installiert."
    { apt-get update && apt-get install -y curl; } || {
        echo "FEHLER: curl fehlt und liess sich nicht installieren (Internetverbindung pruefen)."
        exit 1
    }
fi
tries=0
while ! curl -s --max-time 5 -o /dev/null http://deb.debian.org; do
    tries=$((tries + 1))
    waited=$((tries * 10))
    echo "Kein Internet verfuegbar (Versuch $tries, seit ${waited}s wartend) - erneuter Versuch in 10 Sekunden..."
    sleep 10
done
echo "Internetverbindung erkannt. Warte kurz, bis DNS/Routing sich stabilisiert hat..."
sleep 5

# ---------------------------------------------------------------------------
log "Systemupdate (kann einige Minuten dauern)"
apt_tries=0
until apt-get update; do
    apt_tries=$((apt_tries + 1))
    if [ "$apt_tries" -ge 5 ]; then
        echo "FEHLER: 'apt-get update' ist auch nach $apt_tries Versuchen fehlgeschlagen."
        exit 1
    fi
    echo "'apt-get update' fehlgeschlagen (Versuch $apt_tries) - erneuter Versuch in 10 Sekunden..."
    sleep 10
done

apt-get -y upgrade
# Auf einem minimalen Debian nicht immer vorhanden; App, Portal und die
# Port-Pruefung (ss) weiter unten brauchen sie.
apt-get install -y python3 curl iproute2

# Automatische Sicherheitsupdates - NUR auf dem Raspberry Pi (ein Linux-Server
# wird vom Betreiber selbst gepflegt). Nutzer einer unbeaufsichtigten Pi-Box
# greifen nie selbst per apt ein, ohne das bliebe das System bis zum naechsten
# Komplett-Lauf auf dem Stand von heute. Nur Debian-Security, kein Raspberry-Pi-
# Repo (Kernel/Firmware), kein apt-eigener Auto-Reboot (siehe Neustart-Timer
# weiter unten). Dateiname und Inhalt sind IDENTISCH mit HonigBox (install.sh):
# sind beide Apps auf einem Pi, schreibt die zweite dieselbe Datei nur erneut.
if [ "$IS_PI" -eq 1 ]; then
    log "Automatische Sicherheitsupdates einrichten (Raspberry Pi)"
    apt-get install -y unattended-upgrades || \
        echo "WARNUNG: Konnte unattended-upgrades nicht installieren - es gibt dann keine automatischen Sicherheitsupdates."
    rm -f /etc/apt/apt.conf.d/52honigbox-unattended-upgrades
    cat > /etc/apt/apt.conf.d/52pi-unattended-upgrades << 'UUEOF'
// Angelegt von setup/install.sh (HonigBox/BeeTown). Rueckbau: Datei loeschen.
Unattended-Upgrade::Origins-Pattern {
        "origin=Debian,codename=${distro_codename},label=Debian-Security";
        "origin=Debian,codename=${distro_codename}-security,label=Debian-Security";
};
// Eigene Config-Dateien nie ueberschreiben/nachfragen - sonst haengt das Update.
Dpkg::Options { "--force-confdef"; "--force-confold"; };
// Neustart macht NICHT apt, sondern der Neustart-Timer (kontrolliert, nachts).
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
UUEOF
    cat > /etc/apt/apt.conf.d/20auto-upgrades << 'AUEOF'
// Angelegt von setup/install.sh (HonigBox/BeeTown): Paketlisten + Sicherheitsupdates woechentlich.
APT::Periodic::Update-Package-Lists "7";
APT::Periodic::Unattended-Upgrade "7";
APT::Periodic::AutocleanInterval "7";
AUEOF
fi

# ---------------------------------------------------------------------------
# Nur auf dem Pi: Auf einem Linux-Server entscheidet der Betreiber selbst ueber
# SSH (evtl. bewusst aus, evtl. gar nicht installiert - dann brach dieser
# Befehl wegen set -e die ganze Installation ab).
if [ "$IS_PI" -eq 1 ]; then
    log "SSH aktivieren"
    systemctl enable --now ssh || echo "WARNUNG: SSH konnte nicht aktiviert werden."
fi

if [ "$IS_PI" -eq 0 ]; then
    # -----------------------------------------------------------------------
    log "Avahi (mDNS) installieren, damit .local-Adressen funktionieren"
    # Raspberry Pi OS bringt avahi-daemon von Haus aus mit - ein normaler
    # Linux-Server (insbesondere ein minimaler LXC-Container) in der Regel
    # nicht. Ohne mDNS-Ankuendigung ist der Server trotz ueberall angezeigter
    # ".local"-URLs nur per IP erreichbar.
    apt-get install -y avahi-daemon avahi-utils
    systemctl enable --now avahi-daemon
fi

if [ "$IS_PI" -eq 0 ]; then
    # -----------------------------------------------------------------------
    # Server: Zeitzone nur anfassen, wenn sie noch im Auslieferungszustand
    # UTC steht (z. B. frischer Proxmox-LXC - so lief .205 bis 10.10.2026
    # in UTC, die naechtlichen Timer kamen 2 h spaeter, das Portal zeigte
    # UTC-Zeiten). Eine bewusst gewaehlte andere Zeitzone bleibt. NTP nicht
    # anfassen: im Container macht das der Host, set-ntp scheitert dort.
    AKTUELLE_ZEITZONE="$(timedatectl show -p Timezone --value 2>/dev/null || true)"
    if [ -z "$AKTUELLE_ZEITZONE" ]; then
        AKTUELLE_ZEITZONE="$(readlink /etc/localtime 2>/dev/null | sed 's|.*zoneinfo/||' || true)"
    fi
    case "$AKTUELLE_ZEITZONE" in
        ""|UTC|Etc/UTC|Etc/Universal|Universal|Zulu|Etc/Zulu)
            log "Zeitzone steht auf '${AKTUELLE_ZEITZONE:-nicht gesetzt}' (Auslieferungszustand) - stelle auf Europe/Berlin"
            if timedatectl set-timezone Europe/Berlin 2>/dev/null \
               || ln -sf /usr/share/zoneinfo/Europe/Berlin /etc/localtime; then
                echo "Zeitzone jetzt: $(date +%Z) ($(date '+%H:%M'))"
            else
                echo "WARNUNG: Zeitzone konnte nicht umgestellt werden - Zeiten bleiben in UTC."
            fi
            ;;
        *)
            echo "Zeitzone '$AKTUELLE_ZEITZONE' bewusst gesetzt - bleibt unveraendert."
            ;;
    esac
fi

if [ "$IS_PI" -eq 1 ]; then
    # -----------------------------------------------------------------------
    log "Zeitzone auf Europe/Berlin setzen und Zeit-Synchronisation aktivieren"
    # Frisch installierte Raspberry Pi OS Lite/Core-Systeme starten oft mit
    # Zeitzone UTC statt Europe/Berlin (dadurch wirkt die Uhrzeit 1-2h
    # "falsch", obwohl die Zeit selbst per NTP korrekt synchronisiert ist).
    # Auf einem Linux-Server nur, wenn sie noch auf UTC steht (siehe oben).
    timedatectl set-timezone Europe/Berlin
    timedatectl set-ntp true
    sleep 2
    timedatectl status | grep -E "Zeitzone|Time zone|synchronized|NTP" || true

    # -----------------------------------------------------------------------
    log "WLAN-Modul vorbereiten (rfkill / NetworkManager)"
    if command -v rfkill >/dev/null; then
        rfkill unblock wifi || true
    fi
    if command -v nmcli >/dev/null; then
        nmcli radio wifi on || true
        if systemctl is-active --quiet wpa_supplicant.service; then
            echo "Deaktiviere konkurrierenden wpa_supplicant.service (NetworkManager verwaltet WLAN selbst)."
            systemctl disable --now wpa_supplicant.service || true
            systemctl restart NetworkManager || true
        fi
    fi
fi

# ---------------------------------------------------------------------------
log "BeeTown-App-Verzeichnis einrichten (/opt/imkerei)"
id -u imkerei >/dev/null 2>&1 || useradd --system --home /opt/imkerei --shell /usr/sbin/nologin imkerei

mkdir -p /opt/imkerei/data
# Erst vollstaendig neben das Alte kopieren, dann tauschen: Ist der Datentraeger
# voll oder faellt der Strom aus, bleibt die bisherige App lauffaehig.
rm -rf /opt/imkerei/static.neu /opt/imkerei/static.alt
cp "$APP_SRC_DIR/server.py" /opt/imkerei/server.py.neu
# -L: falls static im Projekt selbst noch als Symlink gepflegt wird, hier
# immer echte Dateien kopieren statt eines (auf dem Zielsystem ungueltigen)
# Symlinks.
cp -rL "$APP_SRC_DIR/static" /opt/imkerei/static.neu
if [ -e /opt/imkerei/static ]; then mv /opt/imkerei/static /opt/imkerei/static.alt; fi
mv /opt/imkerei/static.neu /opt/imkerei/static
mv -f /opt/imkerei/server.py.neu /opt/imkerei/server.py
rm -rf /opt/imkerei/static.alt
cp "$SCRIPT_DIR/imkerei.service" /opt/imkerei/imkerei.service

# Standard-Logo nur beim allerersten Einrichten setzen, damit ein später über
# die App-Einstellungen hochgeladenes Logo bei einem erneuten Lauf (Update)
# nicht überschrieben wird.
if [ -f "$SCRIPT_DIR/data/logo.jpg" ] && [ ! -f /opt/imkerei/data/logo.jpg ]; then
    cp "$SCRIPT_DIR/data/logo.jpg" /opt/imkerei/data/logo.jpg
fi

chown -R imkerei:imkerei /opt/imkerei
chmod -R u+rwX /opt/imkerei/data
if [ -n "$OWNER" ]; then
    # Code/Static-Dateien dem aufrufenden Benutzer zuordnen, damit kuenftige
    # Updates per FTP/SFTP ohne Berechtigungs-Umwege moeglich sind. data/
    # bleibt beim Dienst-Benutzer imkerei, weil dort zur Laufzeit
    # geschrieben wird (Datenbank, Fotos).
    chown -R "$OWNER:$OWNER_GROUP" /opt/imkerei
    chown -R imkerei:imkerei /opt/imkerei/data
fi

cp "$SCRIPT_DIR/imkerei.service" /etc/systemd/system/imkerei.service

# ---------------------------------------------------------------------------
log "Gemeinsames Setup-Portal sicherstellen (/opt/setup-portal)"
# Die Imker-App (BeeTown) registriert sich nur noch bei einem gemeinsamen
# Portal, das auch HonigBox mitnutzen kann, falls sie auf demselben Pi
# installiert ist bzw. wird - siehe apps.d/imkerei.json weiter unten. Das
# Portal selbst ist ein eigenstaendiges Repo (Chrischn73/setup-portal,
# siehe Warnhinweis oben) - existiert es noch nicht, wird hier einmalig
# dessen neuestes Release geladen und installiert. Ist es schon da,
# aktualisiert es sich seitdem taeglich selbst - dieses Skript fasst es
# danach nie wieder an.
mkdir -p /opt/setup-portal/state/imkerei
if [ ! -e /etc/systemd/system/setup-portal.service ]; then
    echo "Portal noch nicht installiert - lade neueste Version von Chrischn73/setup-portal..."
    PORTAL_BOOTSTRAP_TMP="$(mktemp -d)"
    # Mit Wiederholung: DNS/Netzwerk ist kurz nach dem WLAN-Umbau oben
    # (NetworkManager-Neustart) manchmal noch nicht wieder stabil - ist uns
    # schon einmal so passiert ("Could not resolve host: github.com"),
    # obwohl die Internetpruefung ganz oben im Skript da schon lange
    # erfolgreich war.
    portal_dl_tries=0
    until curl -fL "https://github.com/Chrischn73/setup-portal/archive/refs/heads/main.tar.gz" \
        -o "$PORTAL_BOOTSTRAP_TMP/portal.tar.gz"; do
        portal_dl_tries=$((portal_dl_tries + 1))
        if [ "$portal_dl_tries" -ge 5 ]; then
            echo "FEHLER: Konnte das Setup-Portal auch nach $portal_dl_tries Versuchen nicht von GitHub laden."
            exit 1
        fi
        echo "Download fehlgeschlagen (Versuch $portal_dl_tries) - erneuter Versuch in 10 Sekunden..."
        sleep 10
    done
    tar xzf "$PORTAL_BOOTSTRAP_TMP/portal.tar.gz" -C "$PORTAL_BOOTSTRAP_TMP"
    PORTAL_BOOTSTRAP_SRC="$(find "$PORTAL_BOOTSTRAP_TMP" -mindepth 1 -maxdepth 1 -type d | head -1)"
    bash "$PORTAL_BOOTSTRAP_SRC/install.sh"
    rm -rf "$PORTAL_BOOTSTRAP_TMP"
else
    echo "Portal bereits installiert - aktualisiert sich taeglich selbst."
fi

# Screenshots fuer die VPN-Hilfeseite - legt der Nutzer selbst hier ab (per
# SFTP/FileZilla direkt auf dem Server, oder vorher in setup/hilfe-bilder/
# im Projekt, dann kommen sie mit hierher). Komplett optional. Die
# Fritzbox/WireGuard-Anleitung ist app-unabhaengig, siehe "_shared" im
# gemeinsamen Portal.
cp -rn "$SCRIPT_DIR/hilfe-bilder/." /opt/setup-portal/hilfe-bilder/_shared/ 2>/dev/null || true
[ -n "$OWNER" ] && chown -R "$OWNER:$OWNER_GROUP" /opt/setup-portal/hilfe-bilder/_shared

# Migration: eine von einer frueheren install.sh-Version installierte
# eigenstaendige BeeTown-Setup-Seite ablösen. Eigene Auto-Update-Einstellung
# des Nutzers wird dabei uebernommen statt verworfen.
if [ -e /etc/systemd/system/imkerei-wifi-setup.service ]; then
    log "Alte eigenstaendige BeeTown-Setup-Seite ablösen (jetzt gemeinsames Setup-Portal)"
    systemctl disable --now imkerei-wifi-setup.service 2>/dev/null || true
    rm -f /etc/systemd/system/imkerei-wifi-setup.service /etc/default/imkerei-wifi-setup
fi
if [ -f /opt/imkerei-wifi-setup/update.conf ]; then
    cp -n /opt/imkerei-wifi-setup/update.conf /opt/setup-portal/state/imkerei/update.conf
fi
rm -rf /opt/imkerei-wifi-setup

# Auto-Update-Einstellung nur anlegen, falls noch nicht vorhanden - ein
# spaeter am Update-Schalter geaenderter Wert soll bei einem erneuten
# install.sh-Lauf nicht ueberschrieben werden. Standard: AN.
if [ ! -f /opt/setup-portal/state/imkerei/update.conf ]; then
    echo "AUTO_UPDATE=1" > /opt/setup-portal/state/imkerei/update.conf
fi

# ---------------------------------------------------------------------------
log "Backup-Skript einrichten (/opt/backup-scripts)"
mkdir -p /opt/backup-scripts
cp "$SCRIPT_DIR/imkerei-backup.sh" /opt/backup-scripts/
cp "$SCRIPT_DIR/imkerei-backup-rotate.py" /opt/backup-scripts/
cp "$SCRIPT_DIR/imkerei-backup-fingerprint.py" /opt/backup-scripts/
chmod +x /opt/backup-scripts/imkerei-backup.sh
[ -n "$OWNER" ] && chown -R "$OWNER:$OWNER_GROUP" /opt/backup-scripts

cp "$SCRIPT_DIR/imkerei-backup.service" /etc/systemd/system/imkerei-backup.service
cp "$SCRIPT_DIR/imkerei-backup.timer" /etc/systemd/system/imkerei-backup.timer

# ---------------------------------------------------------------------------
log "Update-Check einrichten (taeglich)"
cp "$SCRIPT_DIR/imkerei-update-check.service" /etc/systemd/system/imkerei-update-check.service
cp "$SCRIPT_DIR/imkerei-update-check.timer" /etc/systemd/system/imkerei-update-check.timer

# ---------------------------------------------------------------------------
# Systemupdate-Check mit kontrolliertem Neustart. Das Skript laeuft als root,
# liegt deshalb bewusst NICHT unter /opt/imkerei (dort darf der Dienst-/
# aufrufende Benutzer schreiben), sondern root-eigen unter /usr/local/lib/imkerei.
# Skript wird IMMER kopiert (der Descriptor-file_map unten verweist darauf, das
# Ziel-Verzeichnis muss deshalb auch auf einem Linux-Server existieren) - Timer
# und Dienst gibt es aber NUR auf dem Raspberry Pi.
mkdir -p /usr/local/lib/imkerei
cp "$SCRIPT_DIR/imkerei-systemneustart.py" /usr/local/lib/imkerei/systemneustart.py
chown root:root /usr/local/lib/imkerei/systemneustart.py
chmod 755 /usr/local/lib/imkerei/systemneustart.py
if [ "$IS_PI" -eq 1 ]; then
    log "Systemupdate-Check einrichten (Raspberry Pi)"
    cp "$SCRIPT_DIR/imkerei-systemneustart.service" /etc/systemd/system/imkerei-systemneustart.service
    cp "$SCRIPT_DIR/imkerei-systemneustart.timer" /etc/systemd/system/imkerei-systemneustart.timer
fi

# ---------------------------------------------------------------------------
log "apt-Paket-Cache nur im RAM aufbauen - schont SD-Karte/USB-Stick"
# Nach jedem 'apt update' schreibt apt pkgcache.bin + srcpkgcache.bin
# (zusammen ~140 MB) komplett neu. Mit einem Monitoring-Agent, der stuendlich
# 'apt update' anstoesst (z. B. PatchMon), waren das auf einer HonigBox
# ~3 GiB/Tag. Leerer Pfad = apt baut den Cache bei jedem Aufruf im Speicher
# auf (auf einem Pi 4 ca. 3 s pro apt-Aufruf). Rueckbau: Datei loeschen.
cat > /etc/apt/apt.conf.d/02imker-app-kein-pkgcache << 'APTCACHEEOF'
// Angelegt von BeeTown setup/install.sh - kein Paket-Cache auf dem Datentraeger.
Dir::Cache::pkgcache "";
Dir::Cache::srcpkgcache "";
APTCACHEEOF
rm -f /var/cache/apt/pkgcache.bin /var/cache/apt/srcpkgcache.bin

# ---------------------------------------------------------------------------
log "Ermittle Port des Setup-Portals"
# Die Port-80-Belegungspruefung macht jetzt das Portal-eigene install.sh
# selbst (siehe Bootstrap oben) - hier nur noch auslesen, welchen Port es
# sich dabei ausgesucht hat (Standard: 80).
LANDING_PORT="$(grep -oP '^SETUP_PORTAL_LANDING_PORT=\K[0-9]+' /etc/default/setup-portal 2>/dev/null || echo 80)"

# ---------------------------------------------------------------------------
log "Pruefe Port 8080 fuer BeeTown"
# Gleiche Logik wie bei Port 80 oben: auf einem Linux-Server koennte 8080
# schon von einer anderen Anwendung belegt sein.
# Nur die Port-Zeile anfassen - eigene Eintraege in der Datei bleiben stehen.
setze_app_port() {
    local datei=/etc/default/imkerei rest=""
    if [ -f "$datei" ]; then rest="$(grep -v '^IMKEREI_PORT=' "$datei" || true)"; fi
    if [ -n "$rest" ]; then printf '%s\n' "$rest" > "$datei"; else rm -f "$datei"; fi
    if [ -n "$1" ]; then echo "IMKEREI_PORT=$1" >> "$datei"; fi
}
APP_PID="$(systemctl show -p MainPID --value imkerei.service 2>/dev/null || echo 0)"
PORT8080_PID="$(ss -H -ltnp "sport = :8080" 2>/dev/null | grep -oP 'pid=\K[0-9]+' | head -1 || true)"

if [ -z "$PORT8080_PID" ] || { [ "$PORT8080_PID" = "$APP_PID" ] && [ "$APP_PID" != "0" ]; }; then
    APP_PORT=8080
    echo "Port 8080 ist frei (oder bereits durch BeeTown selbst belegt) - BeeTown laeuft dort."
    setze_app_port ""
else
    APP_PORT=8083
    echo "Port 8080 ist von einem anderen Prozess belegt (PID $PORT8080_PID) - BeeTown laeuft stattdessen auf Port $APP_PORT."
    setze_app_port "$APP_PORT"
fi

# ---------------------------------------------------------------------------
log "BeeTown im gemeinsamen Setup-Portal registrieren"
cat > /opt/setup-portal/apps.d/imkerei.json << JSONEOF
{
  "id": "imkerei",
  "label": "BeeTown Imker-App",
  "emoji": "🐝",
  "beschreibung": "App für die Imkerei-Verwaltung: Bienenstände, Rühr-Vorgänge und Honigverkauf erfassen und dokumentieren.",
  "app_port_default": 8080,
  "app_port_env_file": "/etc/default/imkerei",
  "app_port_env_var": "IMKEREI_PORT",
  "backup": {
    "script": "/opt/backup-scripts/imkerei-backup.sh",
    "prefix": "imkerei-backup",
    "restore_data_prefix": "imkerei/data",
    "restore_target_dir": "/opt/imkerei/data",
    "restore_owner": "imkerei:imkerei",
    "restore_stop_services": ["imkerei.service"],
    "restore_start_services": ["imkerei.service"],
    "restored_label": "Datenbank und Fotos"
  },
  "update": {
    "github_repo": "Chrischn73/beetown",
    "version_file": "/opt/imkerei/static/app.js",
    "version_regex": "APP_VERSION = '([^']+)'",
    "file_map": [
      {"src": "server.py", "dest": "/opt/imkerei/server.py", "mode": "0644", "chown": "imkerei:imkerei"},
      {"src": "static", "dest": "/opt/imkerei/static", "mode": "dir", "chown": "imkerei:imkerei"},
      {"src": "setup/imkerei-backup.sh", "dest": "/opt/backup-scripts/imkerei-backup.sh", "mode": "0755"},
      {"src": "setup/imkerei-backup-rotate.py", "dest": "/opt/backup-scripts/imkerei-backup-rotate.py", "mode": "0644"},
      {"src": "setup/imkerei-backup-fingerprint.py", "dest": "/opt/backup-scripts/imkerei-backup-fingerprint.py", "mode": "0755"},
      {"src": "setup/imkerei-systemneustart.py", "dest": "/usr/local/lib/imkerei/systemneustart.py", "mode": "0755", "chown": "root:root"},
      {"src": "setup/imkerei-systemneustart.timer", "dest": "/etc/systemd/system/imkerei-systemneustart.timer", "mode": "0644"}
    ],
    "services_to_restart": ["imkerei.service"]
  },
  "donate": {
    "text": "Schön, dass BeeTown dir nützt! Die App bleibt kostenlos und werbefrei – über eine kleine Spende für Kaffee & Weiterentwicklung freue ich mich sehr.",
    "url": "https://www.paypal.com/donate/?hosted_button_id=F7WE7N68TBAKE",
    "button_label": "☕ BeeTown unterstützen"
  },
  "companion": {
    "app_id": "honigbox",
    "label": "BeeTown HonigBox",
    "emoji": "🍯",
    "github_repo": "Chrischn73/honigbox",
    "beschreibung": "Überwacht die Tür einer Honig-Verkaufsbox per Kontaktschalter, macht bei jeder Öffnung automatisch Fotos und schickt eine Push-Benachrichtigung ans Handy. Läuft direkt auf einem Raspberry Pi in der Box.",
    "warnung_ohne_pi": "Die HonigBox wurde für einen Raspberry Pi entwickelt und benötigt eine kleine Kamera (Pi-Kamera oder USB-Kamera) sowie einen Türkontakt-Schalter. Dieses System ist kein Raspberry Pi – die Installation ist hier in der Regel nicht sinnvoll."
  }
}
JSONEOF

# ---------------------------------------------------------------------------
log "systemd-Dienste aktivieren"
systemctl daemon-reload
systemctl enable --now imkerei.service
# Explizit neu starten, damit ein aktualisiertes server.py und/oder ein neu
# ermittelter Port (siehe oben) bei einem erneuten install.sh-Lauf auch
# tatsaechlich uebernommen werden - "enable --now" allein wuerde einen
# bereits laufenden Dienst unveraendert weiterlaufen lassen.
systemctl restart imkerei.service
# setup-portal.service selbst wird nicht mehr hier verwaltet - das
# erledigt dessen eigenes install.sh beim Bootstrap oben bzw. der
# taegliche Selbst-Update-Timer des Portals.
systemctl enable --now imkerei-backup.timer
systemctl enable --now imkerei-update-check.timer
[ "$IS_PI" -eq 1 ] && systemctl enable --now imkerei-systemneustart.timer
# Vergleichswert fuer das Setup-Portal ("Setup unvollstaendig" bzw. naecht-
# licher Nachhol-Lauf nach einem reinen Datei-Update) selbst hinterlegen -
# auch bei einem Lauf per Hand ueber SSH, nicht nur, wenn das Portal
# install.sh startet. Ohne Hash meldete das Portal frueher nie etwas, ein
# per SSH installiertes Geraet blieb so dauerhaft auf altem Setup-Stand.
# Vor dem Update-Check-Start, damit der den Lauf nicht ein zweites Mal anstoesst.
mkdir -p /opt/setup-portal/state/imkerei
sha256sum "${BASH_SOURCE[0]}" | cut -d' ' -f1 > /opt/setup-portal/state/imkerei/install_sh.sha256
# Einmaligen ersten Check gleich jetzt anstossen, damit die Startseite nicht
# bis zum ersten Timer-Lauf ohne Update-Information dasteht.
# --no-block: Ist ein Update faellig, wartet der Check bis zu 15 Min. auf die
# Update-Sperre - die haelt das Portal aber, solange es dieses install.sh
# ausfuehrt. Blockierend hiess das: 15 Min. Stillstand am Ende des Laufs.
systemctl start --no-block imkerei-update-check.service || true

is_wifi_connected() {
    nmcli -t -f DEVICE,STATE device status 2>/dev/null \
        | awk -F: '$1=="wlan0" && $2=="connected" {found=1} END{exit !found}'
}

# ---------------------------------------------------------------------------
log "Status"
# "|| true" ist hier wichtig: "systemctl status" gibt einen Exit-Code != 0
# zurueck, sobald ein Dienst nicht "active (running)" ist (z. B. noch beim
# Start). Ohne "|| true" wuerde "set -e" das Skript hier abbrechen, noch
# VOR dem Boot-Bildschirm und den Abschluss-Hinweisen.
systemctl --no-pager status imkerei.service | head -5 || true
echo
systemctl --no-pager status setup-portal.service | head -5 || true
echo
systemctl list-timers imkerei-backup.timer --no-pager || true
echo
echo "App-Test:"
# Der Dienst wurde gerade erst neu gestartet - bis zu 20 Sekunden Zeit geben.
app_ok=0
for _ in $(seq 1 20); do
    if curl -s --max-time 5 -o /dev/null "http://localhost:$APP_PORT/"; then app_ok=1; break; fi
    sleep 1
done
if [ "$app_ok" -eq 1 ]; then
    echo "BeeTown antwortet auf Port $APP_PORT."
else
    echo "WARNUNG: BeeTown antwortet nicht auf Port $APP_PORT. Ursache ansehen mit:"
    echo "         journalctl -u imkerei.service -n 30"
fi

SETUP_URL="http://$(hostname).local"
[ "$LANDING_PORT" -ne 80 ] && SETUP_URL="$SETUP_URL:$LANDING_PORT"

if [ "$IS_PI" -eq 1 ]; then
    # -----------------------------------------------------------------------
    # Hostname-Entscheidung ZUERST, danach erst den Boot-Bildschirm
    # schreiben - sonst landet die alte/neue Hostname-Variante inkonsistent
    # in /etc/issue (z. B. "raspberrypi.local", obwohl der Pi gleich auf
    # "beetown" umbenannt wird und danach neu startet).
    CURRENT_HOSTNAME="$(hostname)"
    EFFECTIVE_HOSTNAME="$CURRENT_HOSTNAME"
    HOSTNAME_CHANGED=0
    if [ "$CURRENT_HOSTNAME" = "$DEFAULT_PI_HOSTNAME" ]; then
        log "Hostname aendern zu '$NEW_HOSTNAME'"
        raspi-config nonint do_hostname "$NEW_HOSTNAME"
        EFFECTIVE_HOSTNAME="$NEW_HOSTNAME"
        HOSTNAME_CHANGED=1
        SETUP_URL="http://$NEW_HOSTNAME.local"
        [ "$LANDING_PORT" -ne 80 ] && SETUP_URL="$SETUP_URL:$LANDING_PORT"
    else
        log "Hostname bleibt unveraendert ('$CURRENT_HOSTNAME' ist nicht mehr der Pi-Standard '$DEFAULT_PI_HOSTNAME')"
    fi

    # -----------------------------------------------------------------------
    log "Boot-Bildschirm einrichten (/etc/issue)"
    # /etc/issue wird aus Fragmenten zusammengesetzt (siehe regen-issue.sh) -
    # "00-" ist die gemeinsame Setup-URL (identischer Inhalt, egal welche
    # App sie zuletzt geschrieben hat), "20-" ist die BeeTown-eigene Zeile.
    # Beide nutzen jetzt $EFFECTIVE_HOSTNAME/das schon aktualisierte
    # $SETUP_URL statt der Werte von VOR der Hostname-Entscheidung. agetty
    # wertet \4{iface} bei jeder Anzeige live aus (siehe regen-issue.sh) -
    # immer aktuelle IP, kein zusaetzlicher Dienst noetig.
    # 00- byte-gleich mit HonigBox (setup/install.sh): live aufgeloeste IP
    # (\4) statt .local - mDNS ist je nach Router/Mesh unzuverlaessig, und auf
    # einer Box mit beiden Apps wechselte die Zeile sonst je nach letztem Lauf.
    ISSUE_PORT_SUFFIX=""
    [ "$LANDING_PORT" -ne 80 ] && ISSUE_PORT_SUFFIX=":$LANDING_PORT"
    cat > /opt/setup-portal/issue.d/00-setup-url.txt << EOF
   Setup / WLAN:        http://\4$ISSUE_PORT_SUFFIX
EOF
    cat > /opt/setup-portal/issue.d/20-imkerei.txt << EOF
   BeeTown:             http://\4:$APP_PORT
EOF
    /opt/setup-portal/regen-issue.sh

    echo
    echo "======================================================================"
    echo " Setup / Übersicht:   $SETUP_URL"
    echo " BeeTown:            http://$EFFECTIVE_HOSTNAME.local:$APP_PORT"
    echo " WLAN-Einstellungen:  $SETUP_URL/wifi (immer erreichbar)"
    echo "======================================================================"
    if ! is_wifi_connected; then
        echo
        echo " Noch kein WLAN eingerichtet:"
        echo " 1. Pi per Netzwerkkabel am Router/Switch angeschlossen lassen"
        if [ "$HOSTNAME_CHANGED" -eq 1 ]; then
            echo " 2. Nach dem gleich folgenden Neustart im Browser aufrufen:"
        else
            echo " 2. Im Browser aufrufen:"
        fi
        echo "        $SETUP_URL  (dort auf 'WLAN-Einstellungen' tippen)"
        echo " 3. WLAN auswaehlen bzw. SSID eingeben, Passwort eintragen,"
        echo "    auf 'Verbinden' tippen"
        echo " 4. Sobald die Verbindung steht: Netzwerkkabel entfernen"
    fi
    echo
    echo " Diese Seiten bleiben dauerhaft erreichbar - WLAN laesst sich darüber"
    echo " jederzeit spaeter wechseln (z. B. nach einem Umzug). Klappt ein"
    echo " Wechsel nicht, faellt der Pi automatisch auf die vorher aktive"
    echo " Verbindung zurueck, damit er erreichbar bleibt."
    echo "======================================================================"
    if [ "$HOSTNAME_CHANGED" -eq 1 ]; then
        echo
        echo "Neustart in 5 Sekunden, um den neuen Hostnamen zu uebernehmen..."
        echo "Danach per SSH neu verbinden: ssh <benutzer>@$EFFECTIVE_HOSTNAME.local"
        sleep 5
        reboot
    else
        echo
        echo "Hostname war bereits angepasst - kein Neustart erforderlich. Fertig."
    fi
else
    echo
    echo "======================================================================"
    echo " Setup / Übersicht:   $SETUP_URL"
    echo " BeeTown:            http://$(hostname).local:$APP_PORT"
    echo "======================================================================"
    echo " Hostname und WLAN dieses Servers wurden nicht veraendert."
    echo " Fertig - kein Neustart erforderlich."
fi
