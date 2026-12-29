#!/usr/bin/env bash
# Ежедневная копия с проверкой восстановления. Запускать планировщиком на сервере:
#   BACKUP_KEY_FILE=/etc/carwash/backup.key DATABASE_OWNER_URL=... BACKUP_DIR=/backups scripts/backup.sh
set -euo pipefail
: "${DATABASE_OWNER_URL:?}" "${BACKUP_DIR:?}" "${BACKUP_KEY_FILE:?}"
mkdir -p "$BACKUP_DIR"; umask 077
file="$BACKUP_DIR/carwash-$(date -u +%Y%m%dT%H%M%SZ).dump.enc"
check="carwash_restore_check_$$"
base="${DATABASE_OWNER_URL%/*}"
counts() { psql "$1" -XAtc "select (select count(*) from companies), (select count(*) from orders), (select coalesce(sum(total),0) from orders), (select coalesce(sum(amount),0) from payments), (select coalesce(sum(amount),0) from payroll_entries), (select count(*) from audit_log)"; }
cleanup() { psql "$base/postgres" -Xqc "drop database if exists $check" >/dev/null 2>&1 || true; }
trap cleanup EXIT
before=$(counts "$DATABASE_OWNER_URL")
pg_dump -Fc "$DATABASE_OWNER_URL" | openssl enc -aes-256-cbc -pbkdf2 -salt -pass "file:$BACKUP_KEY_FILE" -out "$file"
after=$(counts "$DATABASE_OWNER_URL")
psql "$base/postgres" -Xqc "create database $check"
openssl enc -d -aes-256-cbc -pbkdf2 -pass "file:$BACKUP_KEY_FILE" -in "$file" | pg_restore --exit-on-error -d "$base/$check"
restored=$(counts "$base/$check")
# Пока шла копия, могли добавиться заказы, поэтому сверяем с состоянием до и после.
if [[ "$restored" != "$before" && "$restored" != "$after" ]]; then echo "ОШИБКА: копия не совпала: $before / $after / $restored" >&2; exit 1; fi
find "$BACKUP_DIR" -name 'carwash-*.dump.enc' -mtime +30 -delete
echo "Копия проверена: $file ($restored)"
