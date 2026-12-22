# syntax=docker/dockerfile:1
# Candidate ONLY. Never mount a database initialized by the Debian main stack here.
FROM postgres:17-alpine AS prepared
ARG WJBANK_PATCH_EPOCH
# Use Alpine's signed, stable su-exec package. Remove the binary AND the
# compatibility path, so the final root filesystem contains no gosu executable.
RUN set -eux; \
    test -n "$WJBANK_PATCH_EPOCH"; \
    apk upgrade --no-cache; \
    apk add --no-cache su-exec; \
    test -x /usr/local/bin/gosu; \
    for entry in /usr/local/bin/docker-entrypoint.sh /usr/local/bin/docker-ensure-initdb.sh; do \
      test -f "$entry"; \
      grep -F 'exec gosu postgres ' "$entry"; \
      sed -i 's/exec gosu postgres /exec su-exec postgres /g' "$entry"; \
      grep -F 'exec su-exec postgres ' "$entry"; \
      ! grep -F 'exec gosu postgres ' "$entry"; \
    done; \
    rm /usr/local/bin/gosu; \
    test ! -e /usr/local/bin/gosu; \
    test ! -L /usr/local/bin/gosu; \
    test "$(su-exec postgres id -u)" = "$(id -u postgres)"; \
    test "$(su-exec postgres id -u)" != "0"; \
    postgres --version; \
    pg_dump --version; \
    pg_restore --version

# Repackage the COMPLETE patched Alpine rootfs, including the apk database,
# OS identification, dynamic libraries, certificates and license files.
# Unlike adding a whiteout, this does not ship the original binary in parent
# layers. Nothing is excluded from the vulnerability or secret scanner.
FROM scratch AS runtime
LABEL org.opencontainers.image.base.name="docker.io/library/postgres:17-alpine" \
      org.wjbank.postgres.layout="repacked-alpine-rootfs-v1"
COPY --from=prepared / /
ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    LANG=en_US.utf8 \
    PG_MAJOR=17 \
    PGDATA=/var/lib/postgresql/data
USER 0:0
RUN --network=none set -eux; \
    test ! -e /usr/local/bin/gosu; \
    test ! -L /usr/local/bin/gosu; \
    test -s /etc/os-release; \
    apk info -e musl; \
    apk info -e su-exec; \
    test -x /usr/local/bin/docker-entrypoint.sh; \
    test -x /usr/local/bin/docker-enforce-initdb.sh; \
    test "$(su-exec postgres id -u)" = "$(id -u postgres)"; \
    test "$(su-exec postgres id -u)" != "0"; \
    test -d "$PGDATA"; \
    postgres --version | grep -E 'PostgreSQL\) 17\.'; \
    pg_dump --version; \
    pg_restore --version
VOLUME ["/var/lib/postgresql/data"]
ENTRYPOINT ["docker-entrypoint.sh"]
STOPSIGNAL SIGINT
EXPOSE 5432
CMD ["postgres"]
