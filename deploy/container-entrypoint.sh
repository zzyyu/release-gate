#!/bin/sh
set -eu
umask 077
export DESK_BIND="0.0.0.0:$(printf '%s' "$PORT")"
if [ -z "${DESK_ORIGIN:-}" ] && [ -n "${RAILWAY_PUBLIC_DOMAIN:-}" ]; then
    export DESK_ORIGIN="https://$RAILWAY_PUBLIC_DOMAIN"
fi
if [ "${DESK_REQUIRE_VOLUME:-0}" = "1" ] && ! mountpoint -q /data; then
    echo "Persistent SQLite volume must be mounted at /data." >&2
    exit 1
fi
if [ "$(id -u)" = "0" ]; then
    # Railway mounts new volumes as root. Prepare this directory, not its contents.
    chown desk:desk /data
    chmod 700 /data
    exec gosu desk /usr/local/bin/release-review-desk "$@"
fi
exec /usr/local/bin/release-review-desk "$@"
