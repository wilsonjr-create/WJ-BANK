package eu.wjbank.core.settings;
import eu.wjbank.core.identity.*;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Instant;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile({"local","cloud"})
@RequestMapping("/api/v1/settings")
public class SettingsController {
    private final SettingsService service;private final BankingSessionManager sessions;private final LocalIdentityRateLimiter limits;
    public SettingsController(SettingsService service,BankingSessionManager sessions,LocalIdentityRateLimiter limits){this.service=service;this.sessions=sessions;this.limits=limits;}
    private ResponseEntity<?> guard(IdentityPrincipal owner,HttpServletRequest req,boolean write,boolean secret){
        if(owner==null||!owner.isActive(Instant.now())||!service.active(owner.scopeId())){sessions.clear(req);return error(401,"SCOPE_INACTIVE");}
        if(!limits.settingsRequest(owner.scopeId(),write,secret))return ResponseEntity.status(429).cacheControl(CacheControl.noStore()).header("Retry-After","60").body(Map.of("code","TRY_LATER"));
        return null;
    }
    @PostMapping("/profile")
    public ResponseEntity<?> profile(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest req){
        var denied=guard(owner,req,false,false);if(denied!=null)return denied;
        String json=service.snapshot(owner.scopeId());if(json==null){sessions.clear(req);return error(401,"SCOPE_INACTIVE");}
        return ok(json);
    }
    @PostMapping("/save")
    public ResponseEntity<?> save(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest req,@RequestBody(required=false) Map<String,Object> body){
        var denied=guard(owner,req,true,false);if(denied!=null)return denied;
        SettingsPolicy.Preferences command;try{command=SettingsPolicy.decodePreferences(body);}catch(IllegalArgumentException e){return error(400,"INVALID_SETTINGS");}
        var result=service.save(owner,command);if(result.error()==null)return ok(result.json());
        return failure(result.error(),req);
    }
    @PostMapping("/password")
    public ResponseEntity<?> password(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest req,HttpServletResponse res,@RequestBody(required=false) Map<String,Object> body){return security(owner,req,res,body,true);}
    @PostMapping("/revoke")
    public ResponseEntity<?> revoke(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest req,HttpServletResponse res,@RequestBody(required=false) Map<String,Object> body){return security(owner,req,res,body,false);}
    private ResponseEntity<?> security(IdentityPrincipal owner,HttpServletRequest req,HttpServletResponse res,Map<String,Object> body,boolean change){
        var denied=guard(owner,req,true,true);if(denied!=null)return denied;
        if(!(owner instanceof RegisteredIdentity i))return error(403,"REGISTERED_ONLY");
        SettingsPolicy.SecurityRequest command;try{command=SettingsPolicy.decodeSecurity(body,change);}catch(IllegalArgumentException e){return error(400,"INVALID_SETTINGS");}
        String result=service.security(i,command,change);
        if(!"OK".equals(result))return failure(result,req);
        sessions.clear(req);
        // All sessions are now invalid; clear the current browser cookie as well.
        res.addHeader("Set-Cookie","WJBANK_SESSION=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict");
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
    private ResponseEntity<?> failure(String code,HttpServletRequest req){
        return switch(code){
            case "SCOPE_INACTIVE","SESSION_REVOKED"->{sessions.clear(req);yield error(401,code);}
            case "INVALID_SETTINGS","CURRENT_PASSWORD_INVALID"->error(400,code);
            case "SETTINGS_VERSION_CONFLICT"->error(409,code);
            default->throw new IllegalStateException("Unexpected settings response");};
    }
    private static ResponseEntity<String> ok(String json){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).cacheControl(CacheControl.noStore()).body(json);}
    private static ResponseEntity<?> error(int status,String code){return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code",code));}
}
