package eu.wjbank.core.identity;

import java.time.OffsetDateTime;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Profile({"local","cloud"})
public class DemoIdentityService {
    private final JdbcTemplate jdbc;
    private final AuthSecurityService security;

    public DemoIdentityService(JdbcTemplate jdbc,AuthSecurityService security) {
        this.jdbc = jdbc;
        this.security = security;
    }

    @Transactional
    public DemoIdentity open() {
        DemoIdentity identity=jdbc.queryForObject(
                "SELECT scope_id, expires_at FROM bank.open_demo_scope()",
                (rs, row) -> new DemoIdentity(
                        rs.getObject("scope_id", UUID.class),
                        rs.getObject("expires_at", OffsetDateTime.class).toInstant()));
        security.event("DEMO_OPENED",identity.scopeId());
        return identity;
    }
}
