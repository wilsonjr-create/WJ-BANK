package eu.wjbank.core.exchange;
import eu.wjbank.core.identity.*;
import jakarta.servlet.http.HttpServletRequest;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile({"local","cloud"})
@RequestMapping("/api/v1/exchange")
public class ExchangeController {
    private final ExchangeService service;private final ExchangeMarket market;private final BankingSessionManager sessions;private final LocalIdentityRateLimiter limits;
    public ExchangeController(ExchangeService service,ExchangeMarket market,BankingSessionManager sessions,LocalIdentityRateLimiter limits){this.service=service;this.market=market;this.sessions=sessions;this.limits=limits;}
    private ResponseEntity<?> guard(IdentityPrincipal owner,HttpServletRequest request,boolean write){
        if(owner==null||!owner.isActive(Instant.now())||!service.active(owner.scopeId())){sessions.clear(request);return error(HttpStatus.UNAUTHORIZED,"SCOPE_INACTIVE");}
        if(!limits.exchangeRequest(owner.scopeId(),write))return ResponseEntity.status(429).cacheControl(CacheControl.noStore()).header("Retry-After","60").body(Map.of("code","TRY_LATER"));
        return null;
    }
    @PostMapping("/market")
    public ResponseEntity<?> market(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request){
        var denied=guard(owner,request,false);if(denied!=null)return denied;
        var s=market.snapshot();var today=LocalDate.now(ZoneOffset.UTC);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Market(owner.scopeId(),"ECB","EUR",true,s.retrievedAt(),s.providerUnavailable(),ExchangeMarket.usable(s,today),s.days()));
    }
    @PostMapping("/profile")
    public ResponseEntity<?> profile(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request){
        var denied=guard(owner,request,false);if(denied!=null)return denied;
        String json=service.profile(owner.scopeId());if(json==null)return result("SCOPE_INACTIVE",request);
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).cacheControl(CacheControl.noStore()).body(json);
    }
    @PostMapping("/watch")
    public ResponseEntity<?> watch(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) Watch body){
        var denied=guard(owner,request,true);if(denied!=null)return denied;
        try{
            if(body==null||body.currency()==null||!EcbRates.CURRENCIES.contains(body.currency())||body.favorite()==null||body.version()==null||body.version()<0
             ||((body.direction()==null)!=(body.threshold()==null))||(body.direction()!=null&&!Set.of("ABOVE","BELOW").contains(body.direction())))return invalid();
            BigDecimal threshold=body.threshold()==null?null:rate(body.threshold());
            return result(service.watch(owner.scopeId(),body.currency(),body.favorite(),body.direction(),threshold,body.version()),request);
        }catch(IllegalArgumentException failure){return invalid();}
    }
    @PostMapping("/simulate")
    public ResponseEntity<?> simulate(@AuthenticationPrincipal IdentityPrincipal owner,HttpServletRequest request,@RequestBody(required=false) Simulation body){
        var denied=guard(owner,request,true);if(denied!=null)return denied;
        try{
            if(body==null||body.source()==null||body.target()==null||!EcbRates.supported(body.source())||!EcbRates.supported(body.target())||body.source().equals(body.target())
                ||body.amountMinor()==null||!body.amountMinor().matches("[1-9][0-9]{0,8}"))return invalid();
            long amount=Long.parseLong(body.amountMinor());if(amount>100000000)return invalid();UUID id=id(body.id());
            String replay=service.replay(owner.scopeId(),id,body.source(),body.target(),amount);
            if(!"NEW".equals(replay))return result(replay,request);
            var s=market.snapshot();if(!ExchangeMarket.usable(s,LocalDate.now(ZoneOffset.UTC)))return error(HttpStatus.SERVICE_UNAVAILABLE,"EXCHANGE_UNAVAILABLE");
            var day=s.days().getLast();
            // Prevent silent repricing since the screen was rendered (including revised reference rates).
            if(!day.day().toString().equals(body.day())||!day.rates().get(body.source()).equals(body.sourceRate())||!day.rates().get(body.target()).equals(body.targetRate()))
                return error(HttpStatus.CONFLICT,"EXCHANGE_RATE_CHANGED");
            return result(service.save(owner.scopeId(),id,body.source(),body.target(),amount,day.day(),rate(day.rates().get(body.source())),rate(day.rates().get(body.target()))),request);
        }catch(IllegalArgumentException failure){return invalid();}
    }
    private ResponseEntity<?> result(String code,HttpServletRequest request){
        return switch(code){
            case "OK"->ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
            case "SCOPE_INACTIVE"->{sessions.clear(request);yield error(HttpStatus.UNAUTHORIZED,code);}
            case "INVALID_EXCHANGE"->invalid();
            case "EXCHANGE_VERSION_CONFLICT","IDEMPOTENCY_CONFLICT","EXCHANGE_HISTORY_LIMIT"->error(HttpStatus.CONFLICT,code);
            default->throw new IllegalStateException("Unexpected exchange result");
        };
    }
    private static BigDecimal rate(String v){if(v==null||!v.matches("[0-9]{1,7}(\\.[0-9]{1,8})?"))throw new IllegalArgumentException();var n=new BigDecimal(v);if(n.signum()<=0||n.compareTo(BigDecimal.valueOf(1000000))>0)throw new IllegalArgumentException();return n;}
    private static UUID id(String v){if(v==null||!v.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))throw new IllegalArgumentException();return UUID.fromString(v);}
    private static ResponseEntity<?> invalid(){return error(HttpStatus.BAD_REQUEST,"INVALID_EXCHANGE");}
    private static ResponseEntity<?> error(HttpStatus status,String code){return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code",code));}
    public record Market(UUID scopeId,String source,String base,boolean simulated,Instant retrievedAt,boolean providerUnavailable,boolean usable,List<EcbRates.Day> days){}
    public record Watch(String currency,Boolean favorite,String direction,String threshold,Integer version){}
    public record Simulation(String id,String source,String target,String amountMinor,String day,String sourceRate,String targetRate){}
}
