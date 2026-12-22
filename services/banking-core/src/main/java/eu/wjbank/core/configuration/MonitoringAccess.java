package eu.wjbank.core.configuration;

import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;

/** Local-only operational access, never derived from bank credentials or sessions. */
final class MonitoringAccess {
    private MonitoringAccess() {}
    static boolean validToken(String token) {
        return token != null && token.matches("[0-9a-f]{64}");
    }
    static boolean allowed(String secret, HttpServletRequest request) {
        if (!validToken(secret) || !"GET".equals(request.getMethod())
                || !"/actuator/prometheus".equals(request.getRequestURI())
                || request.getQueryString() != null
                || !RequestBoundaryPolicy.localHost(request.getHeader("Host"))
                || !("127.0.0.1".equals(request.getRemoteAddr()) || "::1".equals(request.getRemoteAddr())
                    || "0:0:0:0:0:0:0:1".equals(request.getRemoteAddr()))
                || request.getHeader("Cookie") != null || request.getHeader("Origin") != null
                || request.getHeader("Sec-Fetch-Site") != null) return false;
        var headers = Collections.list(request.getHeaders("X-WJ-Metrics-Key"));
        if (headers.size() != 1 || !validToken(headers.getFirst())) return false;
        return MessageDigest.isEqual(secret.getBytes(StandardCharsets.US_ASCII),
                headers.getFirst().getBytes(StandardCharsets.US_ASCII));
    }
}
