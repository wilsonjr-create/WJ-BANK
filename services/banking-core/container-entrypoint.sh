#!/bin/sh
set -eu
case "${1:-}" in
  migrate)
    test "$#" -eq 1
    exec java -cp '/opt/wjbank/classes:/opt/wjbank/lib/*' eu.wjbank.core.infrastructure.MigrateDatabase
    ;;
  app)
    test "$#" -eq 1
    WJBANK_APP_PASSWORD="$(cat /run/secrets/app_password)"
    case "$WJBANK_APP_PASSWORD" in *[!0-9a-f]*|'') exit 1;; esac
    test "${#WJBANK_APP_PASSWORD}" -eq 64
    export WJBANK_APP_PASSWORD
    # Keep the previously homologated loopback HTTP and runtime privileges.
    exec java -cp '/opt/wjbank/classes:/opt/wjbank/lib/*' eu.wjbank.core.BankingCoreApplication \
      --spring.profiles.active=local \
      --spring.datasource.url=jdbc:postgresql://postgres:5432/wjbank \
      --spring.flyway.enabled=false --spring.flyway.password= \
      --server.address=127.0.0.1 --server.port=8088 \
      --wjbank.exchange.enabled=false
    ;;
  cloud)
    test "$#" -eq 1
    exec java -cp '/opt/wjbank/classes:/opt/wjbank/lib/*' eu.wjbank.core.cloud.CloudBankingCoreApplication
    ;;
  migrate-cloud)
    test "$#" -eq 1
    exec java -cp '/opt/wjbank/classes:/opt/wjbank/lib/*' eu.wjbank.core.cloud.CloudMigrateDatabase
    ;;
  *) exit 2;;
esac
