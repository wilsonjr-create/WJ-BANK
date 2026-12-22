package eu.wjbank.core.identity;

import static org.junit.jupiter.api.Assertions.*;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DemoIdentityTest {
    @Test
    void absoluteExpiryIsExclusive() {
        Instant expiry = Instant.parse("2030-01-01T12:30:00Z");
        DemoIdentity identity = new DemoIdentity(UUID.randomUUID(), expiry);
        assertTrue(identity.isActive(expiry.minusNanos(1)));
        assertFalse(identity.isActive(expiry));
        assertFalse(identity.isActive(expiry.plusSeconds(1)));
    }
    @Test
    void nameIsServerScopeIdentifier() {
        UUID id = UUID.randomUUID();
        assertEquals(id.toString(), new DemoIdentity(id, Instant.now()).getName());
        assertThrows(NullPointerException.class, () -> new DemoIdentity(null, Instant.now()));
    }
}
