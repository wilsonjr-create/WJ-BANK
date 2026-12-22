package eu.wjbank.core.configuration;

import eu.wjbank.core.cloud.CloudEnvironment;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockFilterChain;
import static org.junit.jupiter.api.Assertions.*;

class CloudGatewayPolicyTest {
    // Synthetic test fixtures only; never valid deployment credentials.
    static final String TOKEN="ab".repeat(32);
    static final String HOST="wjbank-test.onrender.com";
    static final String REF="abcdefghijklmnopqrst";
    static final String TLS=":5432/postgres?sslmode=verify-full&sslrootcert=/etc/secrets/supabase-ca.crt";
    static final String DIRECT="jdbc:postgresql://db."+REF+".supabase.co"+TLS;
    @Test void databaseEndpointAndRolesAreStrict(){
        assertTrue(CloudEnvironment.validDatabase(DIRECT,"wjbank_app",false));
        assertTrue(CloudEnvironment.validDatabase(DIRECT,"wjbank_migrator",true));
        String pool="jdbc:postgresql://aws-0-eu-central-1.pooler.supabase.com"+TLS;
        assertTrue(CloudEnvironment.validDatabase(pool,"wjbank_app."+REF,false));
        assertFalse(CloudEnvironment.validDatabase(pool,"postgres."+REF,false));
        assertFalse(CloudEnvironment.validDatabase(DIRECT,"wjbank_migrator",false));
        assertFalse(CloudEnvironment.validDatabase(DIRECT.replace("verify-full","require"),"wjbank_app",false));
        assertFalse(CloudEnvironment.validDatabase(DIRECT+"&user=postgres","wjbank_app",false));
        assertFalse(CloudEnvironment.validDatabase(DIRECT.replace("supabase.co","supabase.co.evil.test"),"wjbank_app",false));
        assertFalse(CloudEnvironment.validDatabase(pool.replace(":5432",":6543"),"wjbank_app."+REF,false));
    }
    @Test void failClosedConfiguration(){
        Map<String,String> env=new HashMap<>(Map.of("WJBANK_DB_JDBC_URL",DIRECT,"WJBANK_DB_APP_USER","wjbank_app",
                "WJBANK_DB_APP_PASSWORD","test-fixture-not-a-real-password".repeat(2),"WJBANK_CLOUD_HOST",HOST,"WJBANK_SERVICE_TOKEN",TOKEN));
        assertDoesNotThrow(()->CloudEnvironment.validate(env,false));
        env.put("WJBANK_DB_MIGRATOR_PASSWORD","not permitted");
        assertThrows(IllegalStateException.class,()->CloudEnvironment.validate(env,false));
        env.remove("WJBANK_DB_MIGRATOR_PASSWORD");
        env.put("WJBANK_SERVICE_TOKEN","a".repeat(64));
        assertThrows(IllegalStateException.class,()->CloudEnvironment.validate(env,false));
        assertThrows(IllegalStateException.class,()->CloudEnvironment.validate(Map.of(),false));
    }
    @Test void serviceGatewayRejectsDirectAndAmbiguousRequests() throws Exception {
        CloudGatewayFilter filter=new CloudGatewayFilter(HOST,TOKEN);
        assertTrue(filter.allowed(HOST,List.of(TOKEN)));
        assertFalse(filter.allowed(HOST,List.of()));
        assertFalse(filter.allowed(HOST,List.of(TOKEN,TOKEN)));
        assertFalse(filter.allowed(HOST,List.of("cd".repeat(32))));
        assertFalse(filter.allowed("wrong.onrender.com",List.of(TOKEN)));
        for(String kind:List.of("missing","duplicate","wrong","origin","valid","health")){
            MockHttpServletRequest req=new MockHttpServletRequest("GET",kind.equals("health")?"/actuator/health":"/api/v1/auth/csrf");
            req.addHeader("Host",HOST);
            if(!kind.equals("missing")&&!kind.equals("health"))req.addHeader("X-WJ-Service-Token",kind.equals("wrong")?"cd".repeat(32):TOKEN);
            if(kind.equals("duplicate"))req.addHeader("X-WJ-Service-Token",TOKEN);
            if(kind.equals("origin"))req.addHeader("Origin","https://example.test");
            MockHttpServletResponse res=new MockHttpServletResponse();
            MockFilterChain chain=new MockFilterChain();
            filter.doFilter(req,res,chain);
            boolean ok=kind.equals("valid")||kind.equals("health");
            assertEquals(ok?200:403,res.getStatus());
            assertEquals(ok,chain.getRequest()!=null);
        }
    }
}
