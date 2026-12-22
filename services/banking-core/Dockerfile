# syntax=docker/dockerfile:1
FROM maven:3.9.12-eclipse-temurin-25-noble AS build
WORKDIR /src
COPY pom.xml .
RUN --mount=type=cache,target=/root/.m2 mvn -B -ntp dependency:go-offline
COPY src ./src
RUN --mount=type=cache,target=/root/.m2 mvn -B -ntp verify && mkdir /out && cd /out && jar xf /src/target/banking-core-0.1.0-SNAPSHOT.jar

FROM eclipse-temurin:25-jre-noble AS runtime
ARG WJBANK_PATCH_EPOCH
# Update signed Ubuntu packages on every candidate build; no stale package cache.
RUN set -eux; test -n "$WJBANK_PATCH_EPOCH"; apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get -y --with-new-pkgs --no-install-recommends upgrade; apt-get check; \
    rm -rf /var/lib/apt/lists/*
WORKDIR /opt/wjbank
COPY --from=build /out/BOOT-INF/classes ./classes
COPY --from=build /out/BOOT-INF/lib ./lib
COPY container-entrypoint.sh ./entrypoint.sh
USER 10001:10001
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=65.0 -XX:+ExitOnOutOfMemoryError"
ENTRYPOINT ["/bin/sh","/opt/wjbank/entrypoint.sh"]
CMD ["app"]
