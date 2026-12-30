#!/bin/bash
# Taegliches Backup des kompletten BeeTown-App-Ordners (Code + data/ inkl.
# SQLite-DB und Fotos). Wird immer lokal unter /opt/backup abgelegt UND
# zusaetzlich auf einen eingerichteten USB-Stick kopiert, falls einer unter
# USB_MOUNT eingehaengt ist (eigene Rotation dort). Aufbewahrung nach dem
# Vater-Sohn-Prinzip (imkerei-backup-rotate.py) statt nur "die letzten N" -
# haelt automatisch taegliche/woechentliche/monatliche/jaehrliche
# Stichproben, ohne dass Zeitplan oder Stufen manuell verwaltet werden
# muessen. Einzige Einstellung ist MAX_BACKUPS (Gesamtanzahl je Ort).
#
# --nur-bei-aenderung (nur der naechtliche Timer, imkerei-backup.service):
# kein neues Archiv, wenn sich seit dem letzten Backup nichts geaendert hat
# (Fingerabdruck per imkerei-backup-fingerprint.py) - schont die SD-Karte,
# wenn die App z. B. im Winter wochenlang nicht benutzt wird. Manuelle
# Backups aus dem Setup-Portal und Backups vor einem Update rufen das Skript
# OHNE Option auf und sichern deshalb immer.
set -euo pipefail

SRC_DIR="/opt/imkerei"
DEST_DIR="/opt/backup"
USB_MOUNT="/mnt/backup-usb"
CONFIG_FILE="/opt/backup-scripts/backup.conf"
SCRIPT_DIR="$(dirname "$(readlink -f "$0")")"
ROTATE_SCRIPT="$SCRIPT_DIR/imkerei-backup-rotate.py"
FINGERPRINT_SCRIPT="$SCRIPT_DIR/imkerei-backup-fingerprint.py"
FINGERPRINT_FILE="$DEST_DIR/.imkerei-fingerprint"
GEPRUEFT_FILE="$DEST_DIR/.imkerei-geprueft"

NUR_BEI_AENDERUNG=0
[ "${1:-}" = "--nur-bei-aenderung" ] && NUR_BEI_AENDERUNG=1

MAX_BACKUPS=30
[ -f "$CONFIG_FILE" ] && source "$CONFIG_FILE"

mkdir -p "$DEST_DIR"

# Zusaetzlich auf den USB-Stick kopieren, falls einer als Backup-Ziel
# eingerichtet ist. Erst versuchen, ihn (erneut) einzuhaengen: wurde der
# Stick zwischenzeitlich ab- und wieder angesteckt, ohne dass der Pi neu
# gestartet wurde, ist er sonst trotz vorhandenem fstab-Eintrag nicht
# eingehaengt. Kein Fehler, falls kein Stick da ist - das lokale Backup
# existiert in jedem Fall bereits.
copy_to_usb() {
    local archive="$1" archive_name
    archive_name="$(basename "$archive")"
    mountpoint -q "$USB_MOUNT" || mount "$USB_MOUNT" >/dev/null 2>&1 || true
    if ! mountpoint -q "$USB_MOUNT"; then
        echo "Kein USB-Stick als Backup-Ziel eingehaengt - nur lokal gesichert."
        return 0
    fi
    if [ -f "$USB_MOUNT/$archive_name" ]; then
        echo "Backup liegt bereits auf dem USB-Stick: $USB_MOUNT/$archive_name"
        return 0
    fi
    # Erst unter anderem Namen, dann umbenennen: ein voller oder abgezogener
    # Stick hinterlaesst sonst ein halbes Archiv, das wie ein gutes aussieht.
    rm -f "$USB_MOUNT"/.imkerei-backup-*.teil
    if ! cp "$archive" "$USB_MOUNT/.$archive_name.teil"; then
        rm -f "$USB_MOUNT/.$archive_name.teil"
        echo "FEHLER: Kopie auf den USB-Stick fehlgeschlagen (Stick voll?) - das lokale Backup ist vorhanden." >&2
        python3 "$ROTATE_SCRIPT" "$USB_MOUNT" "$MAX_BACKUPS"
        return 1
    fi
    mv "$USB_MOUNT/.$archive_name.teil" "$USB_MOUNT/$archive_name"
    echo "Backup zusaetzlich auf USB-Stick kopiert: $USB_MOUNT/$archive_name"
    python3 "$ROTATE_SCRIPT" "$USB_MOUNT" "$MAX_BACKUPS"
}

# Schlaegt die Berechnung fehl, bleibt der Fingerabdruck leer -> es wird
# sicherheitshalber ganz normal gesichert.
fingerprint="$(python3 "$FINGERPRINT_SCRIPT" "$SRC_DIR" 2>/dev/null)" || fingerprint=""

if [ "$NUR_BEI_AENDERUNG" = 1 ] && [ -n "$fingerprint" ] && [ -f "$FINGERPRINT_FILE" ] \
        && [ "$(cat "$FINGERPRINT_FILE")" = "$fingerprint" ]; then
    newest="$(ls -1 "$DEST_DIR"/imkerei-backup-*.tar.gz 2>/dev/null | sort | tail -n 1 || true)"
    if [ -n "$newest" ]; then
        # Fuer "Daten bereinigen" in der App: das neueste Archiv ist noch aktuell
        touch "$GEPRUEFT_FILE" || true
        echo "Keine Aenderung seit dem letzten Backup ($(basename "$newest")) - uebersprungen."
        # Neu eingerichteter/angesteckter Stick bekommt trotzdem den letzten Stand.
        copy_to_usb "$newest"
        exit 0
    fi
fi

timestamp="$(date +%Y-%m-%d-%H%M%S)"
archive_name="imkerei-backup-$timestamp.tar.gz"
archive="$DEST_DIR/$archive_name"

# Erst in eine Hilfsdatei, dann umbenennen - ein abgebrochenes Archiv (Karte
# voll, Lesefehler) darf nie als neuestes Backup dastehen. tar-Exit 1 heisst nur
# "Datei hat sich beim Lesen geaendert" (App laeuft weiter) - Archiv ist brauchbar.
rm -f "$DEST_DIR"/.imkerei-backup-*.teil
teil="$DEST_DIR/.$archive_name.teil"
tar_rc=0
app_name="$(basename "$SRC_DIR")"
tar_args=(-C "$(dirname "$SRC_DIR")" "$app_name")

# Die Datenbank nicht direkt einpacken: Speichert gerade jemand, kann die Kopie
# in sich unstimmig sein. Stattdessen ein Schnappschuss ueber SQLite selbst, der
# im Archiv an derselben Stelle liegt. Klappt er nicht, wie frueher direkt.
rm -rf "$DEST_DIR"/.imkerei-schnappschuss.*
schnappschuss=""
if [ -f "$SRC_DIR/data/app.db" ]; then
    schnappschuss="$(mktemp -d "$DEST_DIR/.imkerei-schnappschuss.XXXXXX")"
    trap 'rm -rf "$schnappschuss"' EXIT
    if python3 - "$SRC_DIR/data/app.db" "$schnappschuss/app.db" <<'PY'
import sqlite3, sys
quelle = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=30)
ziel = sqlite3.connect(sys.argv[2])
quelle.backup(ziel)
ziel.close(); quelle.close()
PY
    then
        chown --reference="$SRC_DIR/data/app.db" "$schnappschuss/app.db" 2>/dev/null || true
        chmod --reference="$SRC_DIR/data/app.db" "$schnappschuss/app.db"
        tar_args=(--exclude="$app_name/data/app.db" --exclude="$app_name/data/app.db-wal"
                  --exclude="$app_name/data/app.db-shm" --exclude="$app_name/data/app.db-journal"
                  --transform="s,^schnappschuss-db/,$app_name/data/,"
                  "${tar_args[@]}" -C "$schnappschuss" schnappschuss-db/app.db)
        mkdir "$schnappschuss/schnappschuss-db"
        mv "$schnappschuss/app.db" "$schnappschuss/schnappschuss-db/app.db"
    else
        rm -rf "${schnappschuss:?}"/*   # der halbe Schnappschuss belegt sonst den Platz fuers Archiv
        echo "WARNUNG: Datenbank-Schnappschuss fehlgeschlagen - Datenbank wird direkt eingepackt." >&2
    fi
fi

tar czf "$teil" "${tar_args[@]}" || tar_rc=$?
if [ "$tar_rc" -gt 1 ]; then
    rm -f "$teil"
    echo "FEHLER: Backup fehlgeschlagen (tar-Fehler $tar_rc, Speicher voll?) - kein neues Archiv angelegt." >&2
    # Trotzdem aufraeumen: ueberzaehlige alte Archive koennen den Platz belegen.
    python3 "$ROTATE_SCRIPT" "$DEST_DIR" "$MAX_BACKUPS"
    exit 1
fi
mv "$teil" "$archive"
echo "Backup erstellt (lokal): $archive"
[ -n "$fingerprint" ] && printf '%s\n' "$fingerprint" > "$FINGERPRINT_FILE"

# Rotation lokal: Vater-Sohn-Prinzip statt einfach nur "die letzten N".
python3 "$ROTATE_SCRIPT" "$DEST_DIR" "$MAX_BACKUPS"

copy_to_usb "$archive"
