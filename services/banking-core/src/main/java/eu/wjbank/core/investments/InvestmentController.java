package eu.wjbank.core.investments;

import eu.wjbank.core.identity.BankingSessionManager;
import eu.wjbank.core.identity.IdentityPrincipal;
import eu.wjbank.core.identity.LocalIdentityRateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile({"local","cloud"})
@RequestMapping("/api/v1/investments")
public class InvestmentController {
    private final InvestmentService service;
    private final BankingSessionManager sessions;
    private final LocalIdentityRateLimiter limits;
    public InvestmentController(InvestmentService service,BankingSessionManager sessions,LocalIdentityRateLimiter limits){this.service=service;this.sessions=sessions;this.limits=limits;}
    private ResponseEntity<?> guard(IdentityPrincipal owner,HttpServletRequest request,boolean write){
        if(owner==null||!owner.isActive(Instant.now())||!service.active(owner.scopeId())){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
        if(!limits.investmentRequest(owner.scopeId(),write))return ResponseEntity.status(429).cacheControl(CacheControl.noStore()).header("Retry-After","60").body(Map.of("code","TRY_LATER"));
        return null;
    }
    @PostMapping("/portfolio")
    public ResponseEntity<?> portfolio(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request){
        var denied=guard(owner,request,false);if(denied!=null)return denied;
        String json=service.snapshot(owner.scopeId());
        if(json==null){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
        return ok(json);
    }
    @PostMapping("/order")
    public ResponseEntity<?> order(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) InvestmentPolicy.Order body){
        var denied=guard(owner,request,true);if(denied!=null)return denied;
        InvestmentPolicy.Validated order;
        try{order=InvestmentPolicy.validate(body);}catch(IllegalArgumentException ex){return error(HttpStatus.BAD_REQUEST,"INVALID_INVESTMENT");}
        var result=service.execute(owner.scopeId(),order);
        if(result==null||result.json()==null)throw new IllegalStateException("Missing investment response");
        if(result.error()==null)return ok(result.json());
        return switch(result.error()){
            case "SCOPE_INACTIVE"->{sessions.clear(request);yield error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
            case "INVALID_INVESTMENT"->error(HttpStatus.BAD_REQUEST,result.error());
            case "ACCOUNT_UNAVAILABLE","IDEMPOTENCY_CONFLICT","INVESTMENT_QUOTE_CHANGED","INVESTMENT_INSUFFICIENT_CASH","INVESTMENT_INSUFFICIENT_UNITS","INVESTMENT_LIMIT"->error(HttpStatus.CONFLICT,result.error());
            default->throw new IllegalStateException("Unexpected investment response");
        };
    }
    private static ResponseEntity<String> ok(String json){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).cacheControl(CacheControl.noStore()).body(json);}
    private static ResponseEntity<?> error(HttpStatus status,String code){return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code",code));}
}
