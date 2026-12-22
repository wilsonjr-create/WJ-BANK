package eu.wjbank.core.identity;

import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Profile({"local","cloud"})
public class RegisteredIdentityService {
    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwords;
    private final String dummyHash;
    private final AuthSecurityService security;

    public RegisteredIdentityService(JdbcTemplate jdbc, PasswordEncoder passwords, AuthSecurityService security) {
        this.jdbc = jdbc;
        this.passwords = passwords;
        this.security = security;
        // Always perform a bcrypt check for a syntactically valid login, even if absent.
        this.dummyHash = passwords.encode(UUID.randomUUID().toString());
    }

    @Transactional
    public void register(String username, String password) {
        String hash = passwords.encode(password);
        UUID scope=jdbc.queryForObject("SELECT bank.create_registered_identity(?, ?)",
                UUID.class, username, hash);
        security.event("REGISTERED",scope);
    }

    @Transactional
    public Optional<RegisteredIdentity> authenticate(String username, String password) {
        var rows = jdbc.query(
                "SELECT scope_id, password_hash, credential_epoch FROM bank.find_registered_identity_v2(?)",
                (rs, row) -> new CredentialRow(rs.getObject("scope_id", UUID.class),
                        rs.getString("password_hash"),rs.getLong("credential_epoch")), username);
        Optional<CredentialRow> match = rows.stream().findFirst();
        boolean valid = passwords.matches(password, match.map(CredentialRow::hash).orElse(dummyHash));
        if (!valid || match.isEmpty()) {
            security.event("LOGIN_REJECTED",null);
            return Optional.empty();
        }
        security.event("LOGIN_ACCEPTED",match.get().scopeId());
        return Optional.of(new RegisteredIdentity(match.get().scopeId(), username,
                Instant.now().plus(Duration.ofMinutes(30)),match.get().epoch()));
    }

    public boolean epochMatches(RegisteredIdentity owner) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT bank.credential_epoch_matches(?,?)",Boolean.class,owner.scopeId(),owner.credentialEpoch()));
    }

    private record CredentialRow(UUID scopeId, String hash,long epoch) {
        @Override public String toString() { return "CredentialRow[redacted]"; }
    }
}
