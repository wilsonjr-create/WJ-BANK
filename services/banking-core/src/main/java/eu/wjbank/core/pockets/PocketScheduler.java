package eu.wjbank.core.pockets;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

@Configuration
@EnableScheduling
@Profile({"local","cloud"})
public class PocketScheduler {
    private static final Logger log=LoggerFactory.getLogger(PocketScheduler.class);
    private final PocketService pockets;
    public PocketScheduler(PocketService pockets){this.pockets=pockets;}
    // Each JDBC call commits independently. Never hold multiple scope locks
    // across a batch. Database locks and the schedule key make parallel workers safe.
    @Scheduled(fixedDelayString="${wjbank.pockets.scheduler.delay-ms:15000}",initialDelayString="${wjbank.pockets.scheduler.initial-ms:5000}")
    public void run(){
        try{
            for(var id:pockets.due()){
                try{pockets.runDue(id);}
                catch(RuntimeException failure){log.warn("Pocket scheduled operation failed; retry on next cycle ({})",failure.getClass().getSimpleName());}
            }
        }catch(RuntimeException failure){log.warn("Pocket schedule scan failed ({})",failure.getClass().getSimpleName());}
    }
}
