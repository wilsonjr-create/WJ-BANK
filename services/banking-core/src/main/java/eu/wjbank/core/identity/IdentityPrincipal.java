package eu.wjbank.core.identity;

import java.io.Serializable;
import java.security.Principal;
import java.time.Instant;
import java.util.UUID;

public sealed interface IdentityPrincipal extends Principal, Serializable permits DemoIdentity, RegisteredIdentity {
    UUID scopeId();
    Instant expiresAt();
    String kind();

    default boolean isActive(Instant now) {
        return now.isBefore(expiresAt());
    }

    @Override
    default String getName() {
        return scopeId().toString();
    }
}
