package eu.wjbank.core.accounts;

import eu.wjbank.core.identity.BankingSessionManager;
import eu.wjbank.core.identity.IdentityPrincipal;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.Map;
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
@RequestMapping("/api/v1/accounts/primary")
public class PrimaryAccountController {
    private final PrimaryAccountService accounts;
    private final BankingSessionManager sessions;

    public PrimaryAccountController(PrimaryAccountService accounts, BankingSessionManager sessions) {
        this.accounts = accounts;
        this.sessions = sessions;
    }

    @GetMapping
    public ResponseEntity<?> read(@AuthenticationPrincipal IdentityPrincipal identity, HttpServletRequest request) {
        return handle(identity, request, false);
    }

    @PostMapping
    public ResponseEntity<?> open(@AuthenticationPrincipal IdentityPrincipal identity, HttpServletRequest request) {
        return handle(identity, request, true);
    }

    private ResponseEntity<?> handle(IdentityPrincipal identity, HttpServletRequest request, boolean opening) {
        if (identity == null || !identity.isActive(Instant.now())) {
            sessions.clear(request);
            return error(HttpStatus.UNAUTHORIZED, "SESSION_EXPIRED");
        }
        var result = opening ? accounts.open(identity) : accounts.read(identity);
        if (!result.activeScope()) {
            sessions.clear(request);
            return error(HttpStatus.UNAUTHORIZED, "SCOPE_INACTIVE");
        }
        if (result.account() == null) return error(HttpStatus.NOT_FOUND, "PRIMARY_ACCOUNT_NOT_OPEN");
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result.account());
    }

    private static ResponseEntity<?> error(HttpStatus status, String code) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code", code));
    }
}
