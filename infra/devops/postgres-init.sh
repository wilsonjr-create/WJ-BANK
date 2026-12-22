#!/bin/bash
(
set -euo pipefail
# Official Postgres entrypoint invokes this only in a new volume.
WJBANK_MIGRATOR_PASSWORD="$(cat /run/secrets/migrator_password)"
WJBANK_APP_PASSWORD="$(cat /run/secrets/app_password)"
[[ "$WJBANK_MIGRATOR_PASSWORD" =~ ^[0-9a-f]{64}$ && "$WJBANK_APP_PASSWORD" =~ ^[0-9a-f]{64}$ ]]
export WJBANK_MIGRATOR_PASSWORD WJBANK_APP_PASSWORD
bash /wjbank/01-roles.sh
unset WJBANK_MIGRATOR_PASSWORD WJBANK_APP_PASSWORD

)
