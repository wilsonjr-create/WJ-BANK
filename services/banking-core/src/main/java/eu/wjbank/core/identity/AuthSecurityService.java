package eu.wjbank.core.identity;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Shared rate admission and minimal audit; secrets never enter the event table. */
@Service
@Profile({"local","cloud"})
public class AuthSecurityService {
    private final JdbcTemplate jdbc;
    public AuthSecurityService(JdbcTemplate jdbc) { this.jdbc=jdbc; }

    static String subject(String canonicalAlias) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(canonicalAlias.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 unavailable",impossible);
        }
    }
    public boolean admit(String kind,String alias) {
        String identifier="LOGIN".equals(kind)?subject(alias):"";
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT bank.take_auth_admission(?,?)",
                Boolean.class,kind,identifier));
    }
    public void event(String kind,UUID scope) {
        jdbc.queryForObject("SELECT bank.record_auth_security_event(?,?::uuid)",UUID.class,kind,scope);
    }
    public String sessionStatus(IdentityPrincipal owner) {
        long epoch=owner instanceof RegisteredIdentity r?r.credentialEpoch():-1L;
        return jdbc.queryForObject("SELECT bank.auth_session_status(?,?,?)",
                String.class,owner.scopeId(),owner.kind(),epoch);
    }
}
