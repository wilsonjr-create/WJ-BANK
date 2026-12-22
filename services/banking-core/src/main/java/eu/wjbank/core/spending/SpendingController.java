package eu.wjbank.core.spending;

import eu.wjbank.core.identity.BankingSessionManager;
import eu.wjbank.core.identity.IdentityPrincipal;
import eu.wjbank.core.identity.LocalIdentityRateLimiter;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile({"local","cloud"})
@RequestMapping("/api/v1/spending")
public class SpendingController {
    private static final Set<String> CATEGORIES=Set.of("FOOD","TRANSPORT","HOUSING","SHOPPING","SERVICES","HEALTH","EDUCATION","LEISURE","OTHER");
    private final SpendingService spending;
    private final BankingSessionManager sessions;
    private final LocalIdentityRateLimiter limits;
    public SpendingController(SpendingService spending,BankingSessionManager sessions,LocalIdentityRateLimiter limits){this.spending=spending;this.sessions=sessions;this.limits=limits;}
    private ResponseEntity<?> guard(IdentityPrincipal owner,HttpServletRequest request,boolean write,boolean export){
        if(owner==null||!owner.isActive(Instant.now())||!spending.active(owner.scopeId())){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
        if(!limits.spendingRequest(owner.scopeId(),write,export))return ResponseEntity.status(429).cacheControl(CacheControl.noStore()).header("Retry-After","60").body(Map.of("code","TRY_LATER"));
        return null;
    }
    @PostMapping("/query")
    public ResponseEntity<?> query(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) Query body){
        var denied=guard(owner,request,false,body!=null&&Integer.valueOf(1000).equals(body.limit()));if(denied!=null)return denied;
        try{
            if(body==null||body.offset()==null||body.limit()==null||body.offset()<0||body.offset()>1000000||(body.limit()!=25&&body.limit()!=1000)
                ||(body.limit()==1000&&body.offset()!=0)||body.search()==null||body.search().length()>100||body.search().chars().anyMatch(Character::isISOControl)
                ||body.filter()==null||(!category(body.filter())&&!Set.of("ALL","SPENDING").contains(body.filter())))return invalid();
            String json=spending.query(owner.scopeId(),month(body.month()),body.filter(),body.search(),body.offset(),body.limit());
            if(json==null)return spending.active(owner.scopeId())?invalid():result("SCOPE_INACTIVE",request);
            return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).cacheControl(CacheControl.noStore()).body(json);
        }catch(IllegalArgumentException|java.time.DateTimeException e){return invalid();}
    }
    @PostMapping("/classify")
    public ResponseEntity<?> classify(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) Classification body){
        var denied=guard(owner,request,true,false);if(denied!=null)return denied;
        try{if(body==null||!category(body.category())||body.version()==null||body.version()<0)return invalid();
            return result(spending.classify(owner.scopeId(),id(body.journalId()),body.category(),body.version()),request);
        }catch(IllegalArgumentException e){return invalid();}
    }
    @PostMapping("/budget")
    public ResponseEntity<?> budget(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) Budget body){
        var denied=guard(owner,request,true,false);if(denied!=null)return denied;
        try{if(body==null||body.category()==null||!CATEGORIES.contains(body.category())||body.version()==null||body.version()<0)return invalid();
            return result(spending.budget(owner.scopeId(),month(body.month()),body.category(),minor(body.limitMinor()),body.version()),request);
        }catch(IllegalArgumentException|java.time.DateTimeException e){return invalid();}
    }
    private ResponseEntity<?> result(String code,HttpServletRequest request){
        return switch(code){
            case "OK"->ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
            case "SCOPE_INACTIVE"->{sessions.clear(request);yield error(HttpStatus.UNAUTHORIZED,code);}
            case "INVALID_SPENDING"->invalid();
            case "SPENDING_UNAVAILABLE","ACCOUNT_NOT_OPEN"->error(HttpStatus.NOT_FOUND,code);
            case "SPENDING_VERSION_CONFLICT"->error(HttpStatus.CONFLICT,code);
            default->throw new IllegalStateException("Unexpected spending result");
        };
    }
    private static boolean category(String v){return v!=null&&(CATEGORIES.contains(v)||v.equals("UNCLASSIFIED")||v.equals("EXCLUDED"));}
    private static LocalDate month(String v){
        if(v==null||!v.matches("[0-9]{4}-[0-9]{2}-01"))throw new IllegalArgumentException();
        var month=LocalDate.parse(v);var now=LocalDate.now(ZoneOffset.UTC).withDayOfMonth(1);
        if(month.isAfter(now)||month.isBefore(now.minusMonths(119)))throw new IllegalArgumentException();return month;
    }
    private static UUID id(String v){if(v==null||!v.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))throw new IllegalArgumentException();return UUID.fromString(v);}
    private static long minor(String v){if(v==null||!v.matches("0|[1-9][0-9]{0,8}"))throw new IllegalArgumentException();long n=Long.parseLong(v);if(n>100000000)throw new IllegalArgumentException();return n;}
    private static ResponseEntity<?> invalid(){return error(HttpStatus.BAD_REQUEST,"INVALID_SPENDING");}
    private static ResponseEntity<?> error(HttpStatus status,String code){return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code",code));}
    public record Query(String month,String filter,String search,Integer offset,Integer limit){}
    public record Classification(String journalId,String category,Integer version){}
    public record Budget(String month,String category,String limitMinor,Integer version){}
}
