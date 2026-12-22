package eu.wjbank.core.identity;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

public record DemoIdentity(UUID scopeId, Instant expiresAt) implements IdentityPrincipal {
    public DemoIdentity {
        Objects.requireNonNull(scopeId, "scopeId");
        Objects.requireNonNull(expiresAt, "expiresAt");
    }
    @Override
    public String kind() { return "DEMO"; }
}
