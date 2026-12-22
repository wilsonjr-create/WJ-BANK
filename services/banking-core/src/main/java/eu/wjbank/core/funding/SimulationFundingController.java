package eu.wjbank.core.funding;

import eu.wjbank.core.identity.BankingSessionManager;
import eu.wjbank.core.identity.IdentityPrincipal;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile({"local","cloud"})
@RequestMapping("/api/v1/accounts/primary/simulation-funding")
public class SimulationFundingController {
    private final SimulationFundingService funding;
    private final BankingSessionManager sessions;

    public SimulationFundingController(SimulationFundingService funding, BankingSessionManager sessions) {
        this.funding=funding;
        this.sessions=sessions;
    }
    @GetMapping
    public ResponseEntity<?> read(@AuthenticationPrincipal IdentityPrincipal identity, HttpServletRequest request) {
        return handle(identity,request,false);
    }
    @PostMapping
    public ResponseEntity<?> claim(@AuthenticationPrincipal IdentityPrincipal identity, HttpServletRequest request) {
        return handle(identity,request,true);
    }
    private ResponseEntity<?> handle(IdentityPrincipal identity,HttpServletRequest request,boolean claim) {
        if (identity==null || !identity.isActive(Instant.now())) {
            sessions.clear(request);
            return error(HttpStatus.UNAUTHORIZED,"SESSION_EXPIRED");
        }
        if (!"REGISTERED".equals(identity.kind())) return error(HttpStatus.FORBIDDEN,"REGISTERED_ONLY");
        if (claim && (request.getQueryString()!=null || request.getContentLengthLong()>0
                || request.getHeader("Transfer-Encoding")!=null)) {
            return error(HttpStatus.BAD_REQUEST,"FUNDING_NO_INPUT_ALLOWED");
        }
        var result=claim?funding.claim(identity):funding.read(identity);
        return switch(result.status()) {
            case "AVAILABLE","CLAIMED" -> ResponseEntity.ok().cacheControl(CacheControl.noStore())
                    .body(new FundingView(result.status(),result.fundingId(),result.amountMinor(),
                            "EUR",result.recordedAt(),result.replayed(),true));
            case "SCOPE_INACTIVE" -> {
                sessions.clear(request);
                yield error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");
            }
            case "ACCOUNT_NOT_OPEN" -> error(claim?HttpStatus.CONFLICT:HttpStatus.NOT_FOUND,result.status());
            case "ACCOUNT_UNAVAILABLE" -> error(HttpStatus.CONFLICT,result.status());
            default -> throw new IllegalStateException("Unexpected simulation funding result");
        };
    }
    private static ResponseEntity<?> error(HttpStatus status,String code) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code",code));
    }
    public record FundingView(String status,UUID fundingId,String amountMinor,String currency,
                              OffsetDateTime recordedAt,boolean replayed,boolean simulated) {}
}
