package eu.wjbank.core.transfers;

import eu.wjbank.core.accounts.PrimaryAccountService;
import eu.wjbank.core.identity.BankingSessionManager;
import eu.wjbank.core.identity.IdentityPrincipal;
import eu.wjbank.core.identity.LocalIdentityRateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile({"local","cloud"})
public class TransferController {
    private final TransferService transfers;
    private final PrimaryAccountService accounts;
    private final BankingSessionManager sessions;
    private final LocalIdentityRateLimiter limits;

    public TransferController(TransferService transfers, PrimaryAccountService accounts, BankingSessionManager sessions,LocalIdentityRateLimiter limits) {
        this.transfers = transfers;
        this.accounts = accounts;
        this.sessions = sessions;
        this.limits = limits;
    }

    @PostMapping("/api/v1/transfers")
    public ResponseEntity<?> transfer(@AuthenticationPrincipal IdentityPrincipal identity,
                                      HttpServletRequest request,
                                      @RequestHeader(value="Idempotency-Key", required=false) String key,
                                      @RequestBody(required=false) TransferRequest body) {
        if (identity == null || !identity.isActive(Instant.now())) {
            sessions.clear(request);
            return error(HttpStatus.UNAUTHORIZED, "SESSION_EXPIRED");
        }
        if (!"REGISTERED".equals(identity.kind())) return error(HttpStatus.FORBIDDEN, "REGISTERED_ONLY");
        if(!limits.transferRequest(identity.scopeId()))return ResponseEntity.status(429).header("Retry-After","60")
                .cacheControl(CacheControl.noStore()).body(Map.of("code","TRY_LATER"));
        TransferPolicy.Input input;
        try {
            if (body == null) throw new IllegalArgumentException();
            input = TransferPolicy.validate(body.recipientRef(), body.amountMinor(), key);
        } catch (IllegalArgumentException invalid) {
            return error(HttpStatus.BAD_REQUEST, "INVALID_TRANSFER");
        }
        var result = transfers.execute(identity, input.recipientRef(), input.minor(), input.key());
        return switch (result.code()) {
            case "COMPLETED" -> ResponseEntity.ok().cacheControl(CacheControl.noStore())
                    .body(new Receipt(result.transferId(), result.recipientRef(), result.amountMinor(),
                            "EUR", result.recordedAt(), result.replayed(), true));
            case "SENDER_INACTIVE" -> {
                sessions.clear(request);
                yield error(HttpStatus.UNAUTHORIZED, "SCOPE_INACTIVE");
            }
            case "INVALID_TRANSFER", "SELF_TRANSFER" -> error(HttpStatus.BAD_REQUEST, result.code());
            case "RECIPIENT_UNAVAILABLE" -> error(HttpStatus.NOT_FOUND, result.code());
            case "INSUFFICIENT_FUNDS", "SENDER_ACCOUNT_UNAVAILABLE", "IDEMPOTENCY_CONFLICT" ->
                    error(HttpStatus.CONFLICT, result.code());
            default -> throw new IllegalStateException("Unexpected transfer result");
        };
    }

    @GetMapping("/api/v1/accounts/primary/statement")
    public ResponseEntity<?> statement(@AuthenticationPrincipal IdentityPrincipal identity, HttpServletRequest request) {
        if (identity == null || !identity.isActive(Instant.now())) {
            sessions.clear(request);
            return error(HttpStatus.UNAUTHORIZED, "SESSION_EXPIRED");
        }
        var account = accounts.read(identity);
        if (!account.activeScope()) {
            sessions.clear(request);
            return error(HttpStatus.UNAUTHORIZED, "SCOPE_INACTIVE");
        }
        if (account.account() == null) return error(HttpStatus.NOT_FOUND, "PRIMARY_ACCOUNT_NOT_OPEN");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new Statement("EUR", true, transfers.statement(identity)));
    }

    private static ResponseEntity<?> error(HttpStatus status, String code) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code", code));
    }
    public record TransferRequest(String recipientRef, String amountMinor) {}
    public record Receipt(UUID transferId, String recipientRef, String amountMinor, String currency,
                          OffsetDateTime recordedAt, boolean replayed, boolean simulated) {}
    public record Statement(String currency, boolean simulated, List<TransferService.Movement> movements) {}
}
