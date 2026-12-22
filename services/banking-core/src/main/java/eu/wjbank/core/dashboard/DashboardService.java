package eu.wjbank.core.dashboard;

import eu.wjbank.core.accounts.PrimaryAccountService;
import eu.wjbank.core.funding.SimulationFundingService;
import eu.wjbank.core.identity.IdentityPrincipal;
import eu.wjbank.core.identity.RegisteredIdentity;
import eu.wjbank.core.transfers.TransferService;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
@Profile({"local","cloud"})
public class DashboardService {
    private final PrimaryAccountService accounts;
    private final TransferService transfers;
    private final SimulationFundingService funding;
    public DashboardService(PrimaryAccountService accounts,TransferService transfers,SimulationFundingService funding) {
        this.accounts=accounts;this.transfers=transfers;this.funding=funding;
    }

    // Consistent account balance and statement from the same database snapshot.
    // No call in this transaction is permitted to mutate financial state.
    @Transactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Snapshot read(IdentityPrincipal identity) {
        var account=accounts.read(identity);
        if(!account.activeScope())return null;
        var movements=account.account()==null?List.<TransferService.Movement>of():transfers.statement(identity);
        var grant="REGISTERED".equals(identity.kind())&&account.account()!=null?funding.read(identity):null;
        return new Snapshot(new Session(identity.scopeId(),identity.kind(),identity.expiresAt(),
                        identity instanceof RegisteredIdentity registered ? registered.username() : null),
                account.account(),movements,grant,Instant.now(),true);
    }
    public record Session(UUID scopeId,String kind,Instant expiresAt,String customerId){}
    public record Snapshot(Session identity,PrimaryAccountService.AccountView account,
                           List<TransferService.Movement> movements,SimulationFundingService.FundingResult funding,
                           Instant capturedAt,boolean simulated){}
}
