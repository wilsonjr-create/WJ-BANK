package eu.wjbank.core.transfers;

import eu.wjbank.core.identity.IdentityPrincipal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class TransferService {
    private final JdbcTemplate jdbc;

    public TransferService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Execution execute(IdentityPrincipal principal, String recipient, long minor, UUID key) {
        // A single database statement owns the entire transaction. Only the
        // authenticated server-side identity can supply the sender UUID.
        return jdbc.queryForObject("SELECT * FROM bank.execute_internal_transfer(?, ?, ?, ?)",
                (rs, row) -> new Execution(rs.getString("result_code"),
                    rs.getObject("transfer_id", UUID.class), rs.getString("recipient_ref"),
                    rs.getString("amount_minor"), rs.getObject("recorded_at", OffsetDateTime.class),
                    rs.getBoolean("replayed")), principal.scopeId(), recipient, minor, key);
    }

    public List<Movement> statement(IdentityPrincipal principal) {
        return jdbc.query("SELECT * FROM bank.read_primary_statement(?)",
                (rs, row) -> new Movement(rs.getObject("journal_id", UUID.class),
                    rs.getString("operation_type"), rs.getString("amount_minor"),
                    rs.getObject("recorded_at", OffsetDateTime.class),
                    rs.getObject("transfer_id", UUID.class), rs.getString("counterpart_ref")),
                principal.scopeId());
    }

    public record Execution(String code, UUID transferId, String recipientRef, String amountMinor,
                            OffsetDateTime recordedAt, boolean replayed) {}
    public record Movement(UUID journalId, String operationType, String amountMinor,
                           OffsetDateTime recordedAt, UUID transferId, String counterpartRef) {}
}
