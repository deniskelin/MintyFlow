#!/bin/bash
set -euo pipefail
cd /opt/mintyflow-production
umask 077
file="backups/${1:-daily}-$(date -u +%Y%m%dT%H%M%SZ).age"
trap 'rm -f "$file.tmp"' EXIT
tar -cf - secrets | age -R recipient -o "$file.keys"
docker exec mintyflow-postgres-db-1 pg_dump -U postgres -Fc mintyflow_prod |
  age -R recipient -o "$file.tmp"
age -d -i backup.key "$file.tmp" | docker exec -i mintyflow-postgres-db-1 pg_restore -f - >/dev/null
age -d -i backup.key "$file.keys" | tar -tf - >/dev/null
mv "$file.tmp" "$file"
echo "$file"
find backups -type f -name 'daily-*.age*' -mtime +30 -delete
