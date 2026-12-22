package eu.wjbank.core.exchange;

import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class ExchangeMarket {
    private static final Logger log=LoggerFactory.getLogger(ExchangeMarket.class);
    private final HttpClient client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build();
    private final boolean enabled;
    private final AtomicBoolean refreshing=new AtomicBoolean();
    private volatile Snapshot snapshot=new Snapshot(List.of(),null,true);
    public ExchangeMarket(@Value("${wjbank.exchange.enabled:true}") boolean enabled){this.enabled=enabled;}
    public record Snapshot(List<EcbRates.Day> days,Instant retrievedAt,boolean providerUnavailable){}
    public Snapshot snapshot(){return snapshot;}
    public static boolean usable(Snapshot s,LocalDate today){return !s.days().isEmpty()&&!s.days().getLast().day().isBefore(today.minusDays(7))&&!s.days().getLast().day().isAfter(today);}
    @Scheduled(fixedDelayString="${wjbank.exchange.delay-ms:900000}",initialDelayString="${wjbank.exchange.initial-ms:1000}")
    public void schedule(){
        if(!enabled||!refreshing.compareAndSet(false,true))return;
        // Do not block the pocket scheduler while the external service responds.
        Thread.startVirtualThread(()->{try{refresh();}finally{refreshing.set(false);}});
    }
    private void refresh(){
        var today=LocalDate.now(ZoneOffset.UTC);var from=today.minusDays(370);
        var uri=URI.create("https://data-api.ecb.europa.eu/service/data/EXR/D."+String.join("+",EcbRates.CURRENCIES)+".EUR.SP00.A?startPeriod="+from+"&endPeriod="+today+"&format=csvdata&detail=dataonly");
        var request=HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(18)).header("Accept","text/csv").GET().build();
        var future=client.sendAsync(request,HttpResponse.BodyHandlers.ofByteArray());
        try{
            var response=future.get(20,TimeUnit.SECONDS);
            if(response.statusCode()!=200||response.body().length>4_000_000)throw new IllegalArgumentException("Invalid ECB response");
            var points=EcbRates.parse(new String(response.body(),StandardCharsets.UTF_8),from,today);
            if(!usable(new Snapshot(points,Instant.now(),false),today))throw new IllegalArgumentException("Outdated ECB observations");
            snapshot=new Snapshot(points,Instant.now(),false);
        }catch(Exception failure){
            future.cancel(true);var old=snapshot;snapshot=new Snapshot(old.days(),old.retrievedAt(),true);
            log.warn("ECB exchange reference refresh unavailable ({})",failure.getClass().getSimpleName());
            if(failure instanceof InterruptedException)Thread.currentThread().interrupt();
        }
    }
}
