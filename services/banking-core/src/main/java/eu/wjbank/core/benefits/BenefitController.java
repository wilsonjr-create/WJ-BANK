package eu.wjbank.core.benefits;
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
@RequestMapping("/api/v1/benefits")
public class BenefitController {
    private final BenefitService service;
    private final BankingSessionManager sessions;
    private final LocalIdentityRateLimiter limits;
    public BenefitController(BenefitService service,BankingSessionManager sessions,LocalIdentityRateLimiter limits){this.service=service;this.sessions=sessions;this.limits=limits;}
    private ResponseEntity<?> guard(IdentityPrincipal owner,HttpServletRequest request,boolean write){
        if(owner==null||!owner.isActive(Instant.now())||!service.active(owner.scopeId())){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
        if(!limits.benefitRequest(owner.scopeId(),write))return ResponseEntity.status(429).cacheControl(CacheControl.noStore()).header("Retry-After","60").body(Map.of("code","TRY_LATER"));
        return null;
    }
    @PostMapping("/profile")
    public ResponseEntity<?> profile(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request){
        var denied=guard(owner,request,false);if(denied!=null)return denied;
        String json=service.snapshot(owner.scopeId());
        if(json==null){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
        return ok(json);
    }
    @PostMapping("/claim")
    public ResponseEntity<?> claim(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) BenefitPolicy.Claim body){
        var denied=guard(owner,request,true);if(denied!=null)return denied;
        BenefitPolicy.ClaimCommand command;
        try{command=BenefitPolicy.claim(body);}catch(IllegalArgumentException e){return error(HttpStatus.BAD_REQUEST,"INVALID_BENEFIT");}
        return result(service.claim(owner.scopeId(),command),request);
    }
    @PostMapping("/redeem")
    public ResponseEntity<?> redeem(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) BenefitPolicy.Redeem body){
        var denied=guard(owner,request,true);if(denied!=null)return denied;
        BenefitPolicy.RedeemCommand command;
        try{command=BenefitPolicy.redeem(body);}catch(IllegalArgumentException e){return error(HttpStatus.BAD_REQUEST,"INVALID_BENEFIT");}
        return result(service.redeem(owner.scopeId(),command),request);
    }
    @PostMapping("/use")
    public ResponseEntity<?> use(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) BenefitPolicy.Use body){
        var denied=guard(owner,request,true);if(denied!=null)return denied;
        java.util.UUID id;
        try{id=BenefitPolicy.use(body);}catch(IllegalArgumentException e){return error(HttpStatus.BAD_REQUEST,"INVALID_BENEFIT");}
        return result(service.use(owner.scopeId(),id),request);
    }
    private ResponseEntity<?> result(BenefitService.Result result,HttpServletRequest request){
        if(result==null||result.json()==null)throw new IllegalStateException("Missing benefit response");
        if(result.error()==null)return ok(result.json());
        return switch(result.error()){
            case "SCOPE_INACTIVE"->{sessions.clear(request);yield error(HttpStatus.UNAUTHORIZED,result.error());}
            case "INVALID_BENEFIT"->error(HttpStatus.BAD_REQUEST,result.error());
            case "BENEFIT_NOT_FOUND"->error(HttpStatus.NOT_FOUND,result.error());
            case "BENEFIT_ALREADY_REDEEMED","BENEFIT_TIER_REQUIRED","BENEFIT_INSUFFICIENT_POINTS","BENEFIT_LIMIT","ACCOUNT_UNAVAILABLE","BENEFIT_PERIOD_CHANGED","BENEFIT_ENROLL_FIRST","BENEFIT_EXPIRED","IDEMPOTENCY_CONFLICT"->error(HttpStatus.CONFLICT,result.error());
            default->throw new IllegalStateException("Unexpected benefit response");
        };
    }
    private static ResponseEntity<String> ok(String json){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).cacheControl(CacheControl.noStore()).body(json);}
    private static ResponseEntity<?> error(HttpStatus status,String code){return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code",code));}
}
