package eu.wjbank.core.statement;

import eu.wjbank.core.identity.BankingSessionManager;
import eu.wjbank.core.identity.IdentityPrincipal;
import eu.wjbank.core.identity.LocalIdentityRateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile({"local","cloud"})
@RequestMapping("/api/v1/accounts/primary/statement")
public class StatementController {
    private final StatementService statement;
    private final BankingSessionManager sessions;
    private final LocalIdentityRateLimiter limits;
    public StatementController(StatementService statement,BankingSessionManager sessions,LocalIdentityRateLimiter limits){
        this.statement=statement;this.sessions=sessions;this.limits=limits;
    }
    @PostMapping("/query")
    public ResponseEntity<?> query(@AuthenticationPrincipal IdentityPrincipal identity,HttpServletRequest request,
                                   @RequestBody(required=false) StatementPolicy.Input input){
        if(identity==null||!identity.isActive(Instant.now())){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SESSION_EXPIRED");}
        StatementPolicy.Query q;
        try{q=StatementPolicy.validate(input);}catch(IllegalArgumentException e){return error(HttpStatus.BAD_REQUEST,"INVALID_STATEMENT_FILTER");}
        if(!limits.statementRead(identity.scopeId(),q.limit()==1000))return ResponseEntity.status(429).cacheControl(CacheControl.noStore())
            .header("Retry-After","60").body(Map.of("code","TRY_LATER"));
        var result=statement.query(identity,q);
        return switch(result.code()){
            case "OK"->ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result.page());
            case "SCOPE_INACTIVE"->{sessions.clear(request);yield error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
            case "ACCOUNT_NOT_OPEN"->error(HttpStatus.NOT_FOUND,"PRIMARY_ACCOUNT_NOT_OPEN");
            case "INVALID_STATEMENT_FILTER"->error(HttpStatus.BAD_REQUEST,result.code());
            default->throw new IllegalStateException("Unexpected statement result");
        };
    }
    private static ResponseEntity<?> error(HttpStatus status,String code){return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code",code));}
}
