package eu.wjbank.core.pockets;
import eu.wjbank.core.identity.BankingSessionManager;
import eu.wjbank.core.identity.IdentityPrincipal;
import eu.wjbank.core.identity.LocalIdentityRateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile({"local","cloud"})
@RequestMapping("/api/v1/pockets")
public class PocketController {
    private final PocketService pockets;
    private final BankingSessionManager sessions;
    private final LocalIdentityRateLimiter limits;
    public PocketController(PocketService pockets,BankingSessionManager sessions,LocalIdentityRateLimiter limits){this.pockets=pockets;this.sessions=sessions;this.limits=limits;}
    private ResponseEntity<?> guard(IdentityPrincipal owner,HttpServletRequest request,boolean write){
        if(owner==null||!owner.isActive(Instant.now())||!pockets.active(owner.scopeId())){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
        if(!limits.pocketRequest(owner.scopeId(),write))return ResponseEntity.status(429).cacheControl(CacheControl.noStore()).header("Retry-After","60").body(Map.of("code","TRY_LATER"));
        return null;
    }
    @GetMapping
    public ResponseEntity<?> list(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request){
        var denied=guard(owner,request,false);if(denied!=null)return denied;
        var result=pockets.list(owner.scopeId());return "OK".equals(result.code())?ok(result.directory()):result(result.code(),request);
    }
    @PostMapping("/create")
    public ResponseEntity<?> create(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) Create body){
        var denied=guard(owner,request,true);if(denied!=null)return denied;if(body==null)return invalid();
        try{return result(pockets.create(owner.scopeId(),PocketPolicy.id(body.id()),PocketPolicy.name(body.name()),PocketPolicy.icon(body.icon()),PocketPolicy.minor(body.targetMinor())),request);}
        catch(IllegalArgumentException e){return invalid();}
    }
    @PostMapping("/configure")
    public ResponseEntity<?> configure(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) Configure body){
        var denied=guard(owner,request,true);if(denied!=null)return denied;if(body==null)return invalid();
        try{return result(pockets.configure(owner.scopeId(),PocketPolicy.id(body.id()),PocketPolicy.version(body.version()),PocketPolicy.name(body.name()),PocketPolicy.icon(body.icon()),PocketPolicy.minor(body.targetMinor()),PocketPolicy.archive(body.archive()),PocketPolicy.schedule(body.autoFrequency(),body.autoMinor(),body.nextDue())),request);}
        catch(IllegalArgumentException e){return invalid();}
    }
    @PostMapping("/move")
    public ResponseEntity<?> move(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) Move body){
        var denied=guard(owner,request,true);if(denied!=null)return denied;if(body==null)return invalid();
        try{
            UUID id=PocketPolicy.id(body.id()),key=PocketPolicy.id(body.key());String direction=PocketPolicy.direction(body.direction());long amount=PocketPolicy.minor(body.amountMinor());
            var moved=pockets.move(owner.scopeId(),id,direction,amount,key);
            return "COMPLETED".equals(moved.code())?ok(new Receipt(owner.scopeId(),id,key,direction,Long.toString(amount),moved.movementId(),moved.journalId(),moved.replayed(),true)):result(moved.code(),request);
        }catch(IllegalArgumentException e){return invalid();}
    }
    @PostMapping("/history")
    public ResponseEntity<?> history(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) History body){
        var denied=guard(owner,request,false);if(denied!=null)return denied;
        try{
            var history=pockets.history(owner.scopeId(),PocketPolicy.id(body==null?null:body.id()));
            return history==null?error(HttpStatus.NOT_FOUND,"POCKET_UNAVAILABLE"):ok(history);
        }catch(IllegalArgumentException e){return invalid();}
    }
    private ResponseEntity<?> result(String code,HttpServletRequest request){
        return switch(code){
            case "OK"->ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
            case "SCOPE_INACTIVE"->{sessions.clear(request);yield error(HttpStatus.UNAUTHORIZED,code);}
            case "INVALID_POCKET"->invalid();
            case "ACCOUNT_NOT_OPEN","POCKET_UNAVAILABLE"->error(HttpStatus.NOT_FOUND,code);
            case "POCKET_REGISTERED_ONLY"->error(HttpStatus.FORBIDDEN,code);
            case "ACCOUNT_UNAVAILABLE","INSUFFICIENT_FUNDS","POCKET_INSUFFICIENT_FUNDS","POCKET_LIMIT","POCKET_VERSION_CONFLICT","POCKET_NOT_EMPTY","IDEMPOTENCY_CONFLICT"->error(HttpStatus.CONFLICT,code);
            default->throw new IllegalStateException("Unexpected pocket result");
        };
    }
    private static ResponseEntity<?> ok(Object body){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);}
    private static ResponseEntity<?> invalid(){return error(HttpStatus.BAD_REQUEST,"INVALID_POCKET");}
    private static ResponseEntity<?> error(HttpStatus status,String code){return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code",code));}
    public record Create(String id,String name,String icon,String targetMinor){}
    public record Configure(String id,Integer version,String name,String icon,String targetMinor,Boolean archive,String autoFrequency,String autoMinor,String nextDue){}
    public record Move(String id,String direction,String amountMinor,String key){}
    public record History(String id){}
    public record Receipt(UUID scopeId,UUID pocketId,UUID key,String direction,String amountMinor,UUID movementId,UUID journalId,boolean replayed,boolean simulated){}
}
