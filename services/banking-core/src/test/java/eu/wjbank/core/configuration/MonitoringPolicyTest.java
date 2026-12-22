package eu.wjbank.core.configuration;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class MonitoringPolicyTest {
    private final String token = "a".repeat(64);
    MockHttpServletRequest probe() {
        var req = new MockHttpServletRequest("GET", "/actuator/prometheus");
        req.setRemoteAddr("127.0.0.1"); req.addHeader("Host","127.0.0.1:8088");
        req.addHeader("X-WJ-Metrics-Key",token); return req;
    }
    @Test void secretsAndBoundaryAreFailClosed() {
        assertTrue(MonitoringAccess.allowed(token,probe()));
        assertFalse(MonitoringAccess.allowed("",probe()));
        assertFalse(MonitoringAccess.allowed("b".repeat(64),probe()));
        var remote=probe();remote.setRemoteAddr("192.0.2.1");assertFalse(MonitoringAccess.allowed(token,remote));
        var duplicate=probe();duplicate.addHeader("X-WJ-Metrics-Key",token);assertFalse(MonitoringAccess.allowed(token,duplicate));
        var cookie=probe();cookie.addHeader("Cookie","WJBANK_SESSION=fake");assertFalse(MonitoringAccess.allowed(token,cookie));
        var origin=probe();origin.addHeader("Origin","http://127.0.0.1:8088");assertFalse(MonitoringAccess.allowed(token,origin));
        var query=probe();query.setQueryString("token=anything");assertFalse(MonitoringAccess.allowed(token,query));
        var wrong=probe();wrong.setMethod("POST");assertFalse(MonitoringAccess.allowed(token,wrong));
    }
    @Test void groupsNeverRetainUserControlledValues() {
        assertEquals("accounts",BankingMetricsFilter.group("/api/v1/accounts/primary/statement"));
        assertEquals("transfers",BankingMetricsFilter.group("/api/v1/transfers/identity-secret"));
        assertEquals("other",BankingMetricsFilter.group("/api/v1/unrecognized-id"));
        assertEquals("OTHER",BankingMetricsFilter.method("ARBITRARY"));
        assertEquals("429",BankingMetricsFilter.status(429));
        assertEquals("OTHER",BankingMetricsFilter.status(418));
    }
}
