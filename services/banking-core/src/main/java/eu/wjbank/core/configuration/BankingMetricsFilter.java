package eu.wjbank.core.configuration;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import org.springframework.web.filter.OncePerRequestFilter;

/** Fixed-cardinality RED metrics. Never materializes request bodies, identities or references. */
final class BankingMetricsFilter extends OncePerRequestFilter {
    static final Set<String> GROUPS = Set.of("auth","accounts","dashboard","transfers","recipients",
            "pockets","goals","spending","exchange","investments","benefits","settings");
    private static final Set<String> STATUS = Set.of("200","201","204","400","401","403","404","409","413","415","429","500","503");
    private record Key(String route, String method, String status) {}
    private final MeterRegistry registry;
    private final ConcurrentHashMap<Key, Timer> timers = new ConcurrentHashMap<>();
    BankingMetricsFilter(MeterRegistry registry) { this.registry = registry; }
    static String group(String path) {
        if (path == null || !path.startsWith("/api/v1/")) return "other";
        String suffix = path.substring(8);
        int slash = suffix.indexOf('/');
        String first = slash < 0 ? suffix : suffix.substring(0, slash);
        return GROUPS.contains(first) ? first : "other";
    }
    static String method(String method) { return "GET".equals(method) || "POST".equals(method) ? method : "OTHER"; }
    static String status(int status) {
        String s = Integer.toString(status);
        return STATUS.contains(s) ? s : status >= 500 && status < 600 ? "5XX_OTHER" : "OTHER";
    }
    @Override protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/api/v1/");
    }
    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        long start = System.nanoTime();
        boolean completed = false;
        try {
            chain.doFilter(request, response);
            completed = true;
        } finally {
            // Telemetry failure must never change the outcome of a financial request.
            try {
                Key key = new Key(group(request.getRequestURI()), method(request.getMethod()),
                        status(completed ? response.getStatus() : 500));
                timers.computeIfAbsent(key, k -> Timer.builder("wjbank.http.duration")
                        .description("Banking HTTP duration by bounded route group, method and status")
                        .tags("route", k.route(), "method", k.method(), "status", k.status())
                        .serviceLevelObjectives(Duration.ofMillis(10), Duration.ofMillis(25), Duration.ofMillis(50),
                                Duration.ofMillis(100), Duration.ofMillis(250), Duration.ofMillis(500),
                                Duration.ofSeconds(1), Duration.ofSeconds(2), Duration.ofSeconds(5), Duration.ofSeconds(10))
                        .register(registry)).record(System.nanoTime() - start, TimeUnit.NANOSECONDS);
            } catch (RuntimeException ignored) {
                // No request attributes or exception payloads are logged.
            }
        }
    }
}
