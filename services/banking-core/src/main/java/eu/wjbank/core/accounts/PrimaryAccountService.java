package eu.wjbank.core.accounts;

import eu.wjbank.core.identity.IdentityPrincipal;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class PrimaryAccountService {
    private final JdbcTemplate jdbc;

    public PrimaryAccountService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Result read(IdentityPrincipal identity) {
        return query(identity, "SELECT * FROM bank.read_primary_account(?)");
    }

    public Result open(IdentityPrincipal identity) {
        return query(identity, "SELECT * FROM bank.ensure_primary_account(?)");
    }

    private Result query(IdentityPrincipal identity, String sql) {
        // The UUID comes exclusively from the authenticated server-side principal.
        List<AccountView> rows = jdbc.query(sql, (rs, n) -> new AccountView(
                rs.getObject("account_id", UUID.class),
                rs.getString("public_ref"),
                rs.getString("currency"),
                rs.getString("status"),
                rs.getString("balance_minor"),
                identity.kind(), true), identity.scopeId());
        if (rows.isEmpty()) return new Result(false, null);
        AccountView view = rows.getFirst();
        return new Result(true, view.accountId() == null ? null : view);
    }

    public record Result(boolean activeScope, AccountView account) {}

    // Exact minor-unit integer encoded as a string, avoiding JS number rounding.
    public record AccountView(UUID accountId, String publicRef, String currency,
                              String status, String balanceMinor, String identityKind,
                              boolean simulated) {}
}
