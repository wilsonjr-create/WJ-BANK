package eu.wjbank.core.identity;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class CredentialsPolicyTest {
    @Test
    void canonicalAliasAndValidation() {
        assertEquals("demo.user", CredentialsPolicy.username(" Demo.User "));
        assertThrows(IllegalArgumentException.class, () -> CredentialsPolicy.username("x"));
        assertThrows(IllegalArgumentException.class, () -> CredentialsPolicy.username("demo@example.test"));
    }

    @Test
    void passwordPreservesSpacesAndEnforcesBcryptByteBoundary() {
        assertEquals("long pass phrase ", CredentialsPolicy.password("long pass phrase "));
        assertThrows(IllegalArgumentException.class, () -> CredentialsPolicy.password("short"));
        assertEquals("a".repeat(72), CredentialsPolicy.password("a".repeat(72)));
        assertThrows(IllegalArgumentException.class, () -> CredentialsPolicy.password("a".repeat(73)));
        assertThrows(IllegalArgumentException.class, () -> CredentialsPolicy.password("é".repeat(37)));
        assertThrows(IllegalArgumentException.class, () -> CredentialsPolicy.password("longpassphrase\0"));
    }

    @Test
    void transferRateLimiterRejectsExcessAndIsolatesScopes() {
        var limit = new LocalIdentityRateLimiter();
        var scope=java.util.UUID.randomUUID();
        for (int i=0;i<120;i++) assertTrue(limit.transferRequest(scope));
        assertFalse(limit.transferRequest(scope));
        assertTrue(limit.transferRequest(java.util.UUID.randomUUID()));
    }
}
