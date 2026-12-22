package eu.wjbank.core.goals;

import eu.wjbank.core.identity.BankingSessionManager;
import eu.wjbank.core.identity.IdentityPrincipal;
import eu.wjbank.core.identity.LocalIdentityRateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile({"local","cloud"})
@RequestMapping("/api/v1/goals")
public class GoalController {
    private final GoalService goals;
    private final BankingSessionManager sessions;
    private final LocalIdentityRateLimiter limits;
    public GoalController(GoalService goals,BankingSessionManager sessions,LocalIdentityRateLimiter limits){this.goals=goals;this.sessions=sessions;this.limits=limits;}
    private ResponseEntity<?> guard(IdentityPrincipal owner,HttpServletRequest request,boolean write){
        if(owner==null||!owner.isActive(Instant.now())||!goals.active(owner.scopeId())){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
        if(!limits.goalRequest(owner.scopeId(),write))return ResponseEntity.status(429).cacheControl(CacheControl.noStore()).header("Retry-After","60").body(Map.of("code","TRY_LATER"));
        return null;
    }
    @GetMapping
    public ResponseEntity<?> list(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request){
        var denied=guard(owner,request,false);if(denied!=null)return denied;
        return ok(goals.list(owner.scopeId()));
    }
    @PostMapping("/save")
    public ResponseEntity<?> save(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) Save body){
        var denied=guard(owner,request,true);if(denied!=null)return denied;
        try{
            if(body==null||body.version()==null||body.pocketVersion()==null||body.archive()==null||body.priority()==null||body.deadline()==null
                ||!body.deadline().matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))return invalid();
            String code=goals.save(owner.scopeId(),id(body.pocketId()),body.version(),body.pocketVersion(),minor(body.targetMinor()),LocalDate.parse(body.deadline()),body.priority(),minor(body.monthlyMinor()),body.archive());
            return switch(code){
                case "OK"->ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
                case "SCOPE_INACTIVE"->{sessions.clear(request);yield error(HttpStatus.UNAUTHORIZED,code);}
                case "INVALID_GOAL"->invalid();
                case "GOAL_UNAVAILABLE"->error(HttpStatus.NOT_FOUND,code);
                case "GOAL_VERSION_CONFLICT"->error(HttpStatus.CONFLICT,code);
                default->throw new IllegalStateException("Unexpected goal result");
            };
        }catch(IllegalArgumentException|java.time.DateTimeException e){return invalid();}
    }
    @PostMapping("/history")
    public ResponseEntity<?> history(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) History body){
        var denied=guard(owner,request,false);if(denied!=null)return denied;
        try{var history=goals.history(owner.scopeId(),id(body==null?null:body.pocketId()));return history==null?error(HttpStatus.NOT_FOUND,"GOAL_UNAVAILABLE"):ok(history);}
        catch(IllegalArgumentException e){return invalid();}
    }
    private static UUID id(String v){if(v==null||!v.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))throw new IllegalArgumentException();return UUID.fromString(v);}
    private static long minor(String v){if(v==null||!v.matches("0|[1-9][0-9]{0,8}"))throw new IllegalArgumentException();long n=Long.parseLong(v);if(n>100000000)throw new IllegalArgumentException();return n;}
    private static ResponseEntity<?> ok(Object body){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);}
    private static ResponseEntity<?> invalid(){return error(HttpStatus.BAD_REQUEST,"INVALID_GOAL");}
    private static ResponseEntity<?> error(HttpStatus status,String code){return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code",code));}
    public record Save(String pocketId,Integer version,Integer pocketVersion,String targetMinor,String deadline,String priority,String monthlyMinor,Boolean archive){}
    public record History(String pocketId){}
}
