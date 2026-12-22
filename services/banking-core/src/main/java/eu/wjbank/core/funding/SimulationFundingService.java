package eu.wjbank.core.funding;

import eu.wjbank.core.identity.IdentityPrincipal;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class SimulationFundingService {
    private final JdbcTemplate jdbc;
    public SimulationFundingService(JdbcTemplate jdbc) { this.jdbc=jdbc; }

    public FundingResult read(IdentityPrincipal principal) {
        return execute(principal, "SELECT * FROM bank.read_simulation_funding(?)");
    }
    public FundingResult claim(IdentityPrincipal principal) {
        return execute(principal, "SELECT * FROM bank.claim_simulation_funding(?)");
    }
    private FundingResult execute(IdentityPrincipal principal, String sql) {
        // No client-supplied scope, currency or amount.
        return jdbc.queryForObject(sql, (rs,n) -> new FundingResult(
                rs.getString("result_code"), rs.getObject("funding_id", UUID.class),
                rs.getString("amount_minor"), rs.getObject("recorded_at", OffsetDateTime.class),
                rs.getBoolean("replayed")), principal.scopeId());
    }

    public record FundingResult(String status, UUID fundingId, String amountMinor,
                                OffsetDateTime recordedAt, boolean replayed) {}
}
