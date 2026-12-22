package eu.wjbank.core.recipients;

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
@RequestMapping("/api/v1/recipients")
public class RecipientController {
    private final RecipientService recipients;
    private final BankingSessionManager sessions;
    private final LocalIdentityRateLimiter limits;
    public RecipientController(RecipientService recipients,BankingSessionManager sessions,LocalIdentityRateLimiter limits) {
        this.recipients=recipients;this.sessions=sessions;this.limits=limits;
    }
    private ResponseEntity<?> guard(IdentityPrincipal identity,HttpServletRequest request) {
        if(identity==null||!identity.isActive(Instant.now())){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SESSION_EXPIRED");}
        if(!"REGISTERED".equals(identity.kind()))return error(HttpStatus.FORBIDDEN,"REGISTERED_ONLY");
        if(!recipients.active(identity)){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
        return null;
    }
    @GetMapping
    public ResponseEntity<?> list(@AuthenticationPrincipal IdentityPrincipal identity,HttpServletRequest request) {
        var denied=guard(identity,request);if(denied!=null)return denied;
        if(!limits.recipientRead(identity.scopeId()))return limited();
        return ok(new RecipientService.Directory(identity.scopeId(),recipients.list(identity),true));
    }
    @PostMapping("/lookup")
    public ResponseEntity<?> lookup(@AuthenticationPrincipal IdentityPrincipal identity,HttpServletRequest request,@RequestBody(required=false) LookupInput body) {
        var denied=guard(identity,request);if(denied!=null)return denied;
        if(!limits.recipientLookup(identity.scopeId()))return limited();
        try{
            String ref=recipients.lookup(identity,RecipientPolicy.query(body==null?null:body.query()));
            return ref==null?error(HttpStatus.NOT_FOUND,"RECIPIENT_UNAVAILABLE"):ok(new RecipientService.Lookup(identity.scopeId(),ref,true,true));
        }catch(IllegalArgumentException e){return invalid();}
    }
    @PostMapping("/create")
    public ResponseEntity<?> create(@AuthenticationPrincipal IdentityPrincipal identity,HttpServletRequest request,@RequestBody(required=false) CreateInput body) {
        var denied=guard(identity,request);if(denied!=null)return denied;
        if(!limits.recipientWrite(identity.scopeId()))return limited();
        if(body==null)return invalid();
        try{return mutation(recipients.create(identity,RecipientPolicy.reference(body.recipientRef()),RecipientPolicy.label(body.label()),RecipientPolicy.favorite(body.favorite())),request);}
        catch(IllegalArgumentException e){return invalid();}
    }
    @PostMapping("/update")
    public ResponseEntity<?> update(@AuthenticationPrincipal IdentityPrincipal identity,HttpServletRequest request,@RequestBody(required=false) UpdateInput body) {
        var denied=guard(identity,request);if(denied!=null)return denied;
        if(!limits.recipientWrite(identity.scopeId()))return limited();
        if(body==null)return invalid();
        try{return mutation(recipients.update(identity,RecipientPolicy.id(body.id()),RecipientPolicy.version(body.version()),RecipientPolicy.label(body.label()),RecipientPolicy.favorite(body.favorite())),request);}
        catch(IllegalArgumentException e){return invalid();}
    }
    @PostMapping("/delete")
    public ResponseEntity<?> delete(@AuthenticationPrincipal IdentityPrincipal identity,HttpServletRequest request,@RequestBody(required=false) DeleteInput body) {
        var denied=guard(identity,request);if(denied!=null)return denied;
        if(!limits.recipientWrite(identity.scopeId()))return limited();
        if(body==null)return invalid();
        try{return mutation(recipients.delete(identity,RecipientPolicy.id(body.id()),RecipientPolicy.version(body.version())),request);}
        catch(IllegalArgumentException e){return invalid();}
    }
    @PostMapping("/history")
    public ResponseEntity<?> history(@AuthenticationPrincipal IdentityPrincipal identity,HttpServletRequest request,@RequestBody(required=false) HistoryInput body) {
        var denied=guard(identity,request);if(denied!=null)return denied;
        if(!limits.recipientRead(identity.scopeId()))return limited();
        try{
            var activity=recipients.activity(identity,RecipientPolicy.id(body==null?null:body.id()));
            return activity==null?error(HttpStatus.NOT_FOUND,"RECIPIENT_NOT_FOUND"):ok(activity);
        }catch(IllegalArgumentException e){return invalid();}
    }
    private ResponseEntity<?> mutation(String code,HttpServletRequest request) {
        return switch(code){
            case "OK"->ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
            case "SCOPE_INACTIVE"->{sessions.clear(request);yield error(HttpStatus.UNAUTHORIZED,code);}
            case "RECIPIENT_NOT_FOUND","RECIPIENT_UNAVAILABLE"->error(HttpStatus.NOT_FOUND,code);
            case "RECIPIENT_EXISTS","RECIPIENT_LIMIT","RECIPIENT_VERSION_CONFLICT"->error(HttpStatus.CONFLICT,code);
            case "INVALID_RECIPIENT"->invalid();
            default->throw new IllegalStateException("Unexpected recipient result");
        };
    }
    private static ResponseEntity<?> ok(Object body){return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);}
    private static ResponseEntity<?> invalid(){return error(HttpStatus.BAD_REQUEST,"INVALID_RECIPIENT");}
    private static ResponseEntity<?> error(HttpStatus status,String code){return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code",code));}
    private static ResponseEntity<?> limited(){return ResponseEntity.status(429).cacheControl(CacheControl.noStore()).header("Retry-After","60").body(Map.of("code","TRY_LATER"));}
    public record LookupInput(String query){}
    public record CreateInput(String recipientRef,String label,Boolean favorite){}
    public record UpdateInput(String id,Integer version,String label,Boolean favorite){}
    public record DeleteInput(String id,Integer version){}
    public record HistoryInput(String id){}
}
