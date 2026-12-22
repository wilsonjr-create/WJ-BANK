package eu.wjbank.core.identity;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

public record RegisteredIdentity(UUID scopeId, String username, Instant expiresAt, long credentialEpoch) implements IdentityPrincipal {
    public RegisteredIdentity {
        Objects.requireNonNull(scopeId, "scopeId");
        Objects.requireNonNull(username, "username");
        Objects.requireNonNull(expiresAt, "expiresAt");
        if(credentialEpoch<0)throw new IllegalArgumentException("epoch");
    }
    @Override
    public String kind() { return "REGISTERED"; }
}
