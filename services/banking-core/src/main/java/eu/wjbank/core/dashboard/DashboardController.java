package eu.wjbank.core.dashboard;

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
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile({"local","cloud"})
public class DashboardController {
    private final DashboardService dashboard;
    private final BankingSessionManager sessions;
    public DashboardController(DashboardService dashboard,BankingSessionManager sessions){
        this.dashboard=dashboard;this.sessions=sessions;
    }
    @GetMapping("/api/v1/dashboard")
    public ResponseEntity<?> read(@AuthenticationPrincipal IdentityPrincipal identity,HttpServletRequest request){
        if(identity==null||!identity.isActive(Instant.now())){
            sessions.clear(request);
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).cacheControl(CacheControl.noStore()).body(Map.of("code","SESSION_EXPIRED"));
        }
        var snapshot=dashboard.read(identity);
        if(snapshot==null){
            sessions.clear(request);
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).cacheControl(CacheControl.noStore()).body(Map.of("code","SCOPE_INACTIVE"));
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(snapshot);
    }
}
