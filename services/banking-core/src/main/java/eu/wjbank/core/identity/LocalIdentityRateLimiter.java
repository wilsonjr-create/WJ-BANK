package eu.wjbank.core.identity;

import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/** Bounded single-process limiter. Replace with a shared limit store before public use. */
@Component
@Profile({"local","cloud"})
public class LocalIdentityRateLimiter {
    private static final long WINDOW_NANOS = Duration.ofMinutes(1).toNanos();
    private static final int MAX_KEYS = 1024;
    private final Map<String, Window> windows = new HashMap<>();

    private record Window(long started, int count) {}

    private boolean take(String key, int limit, long now) {
        Window previous = windows.get(key);
        if (previous == null || now - previous.started() >= WINDOW_NANOS) {
            // Expire stale entries, then fail closed rather than growing without bound.
            if (windows.size() >= MAX_KEYS) {
                windows.entrySet().removeIf(e -> now - e.getValue().started() >= WINDOW_NANOS);
                if (windows.size() >= MAX_KEYS && !windows.containsKey(key)) return false;
            }
            windows.put(key, new Window(now, 1));
            return true;
        }
        if (previous.count() >= limit) return false;
        windows.put(key, new Window(previous.started(), previous.count() + 1));
        return true;
    }

    public synchronized boolean authenticatedRequest(java.util.UUID scope) {
        long now=System.nanoTime();
        return take("api:global",3000,now)&&take("api:"+scope,300,now);
    }
    public synchronized boolean transferRequest(java.util.UUID scope) {
        long now=System.nanoTime();
        return take("transfer:global",600,now)&&take("transfer:"+scope,120,now);
    }
    public synchronized boolean recipientLookup(java.util.UUID scope) {
        long now = System.nanoTime();
        return take("recipient-lookup:global", 180, now) && take("recipient-lookup:" + scope, 20, now);
    }

    public synchronized boolean recipientWrite(java.util.UUID scope) {
        long now = System.nanoTime();
        return take("recipient-write:global", 240, now) && take("recipient-write:" + scope, 40, now);
    }

    public synchronized boolean recipientRead(java.util.UUID scope) {
        long now = System.nanoTime();
        return take("recipient-read:global", 600, now) && take("recipient-read:" + scope, 100, now);
    }
    public synchronized boolean statementRead(java.util.UUID scope,boolean export) {
        long now=System.nanoTime();
        String key=export?"statement-export":"statement-read";
        return take(key+":global",export?40:600,now)&&take(key+":"+scope,export?5:60,now);
    }
    public synchronized boolean pocketRequest(java.util.UUID scope,boolean write) {
        long now=System.nanoTime();String key=write?"pocket-write":"pocket-read";
        return take(key+":global",write?240:600,now)&&take(key+":"+scope,write?40:100,now);
    }
    public synchronized boolean goalRequest(java.util.UUID scope,boolean write) {
        long now=System.nanoTime();String key=write?"goal-write":"goal-read";
        return take(key+":global",write?240:600,now)&&take(key+":"+scope,write?40:100,now);
    }
    public synchronized boolean spendingRequest(java.util.UUID scope,boolean write,boolean export) {
        long now=System.nanoTime();String key=write?"spend-write":export?"spend-export":"spend-read";
        return take(key+":global",write?240:export?40:600,now)&&take(key+":"+scope,write?40:export?5:100,now);
    }
    public synchronized boolean exchangeRequest(java.util.UUID scope,boolean write) {
        long now=System.nanoTime();String key=write?"exchange-write":"exchange-read";
        return take(key+":global",write?240:600,now)&&take(key+":"+scope,write?40:100,now);
    }
    public synchronized boolean investmentRequest(java.util.UUID scope,boolean write) {
        long now=System.nanoTime();String key=write?"investment-write":"investment-read";
        return take(key+":global",write?240:600,now)&&take(key+":"+scope,write?40:100,now);
    }
    public synchronized boolean benefitRequest(java.util.UUID scope,boolean write) {
        long now=System.nanoTime();String key=write?"benefit-write":"benefit-read";
        return take(key+":global",write?240:600,now)&&take(key+":"+scope,write?40:100,now);
    }
    public synchronized boolean settingsRequest(java.util.UUID scope,boolean write,boolean secret) {
        long now=System.nanoTime();String key=secret?"settings-secret":write?"settings-write":"settings-read";
        return take(key+":global",secret?30:write?240:600,now)&&take(key+":"+scope,secret?5:write?40:100,now);
    }
}
