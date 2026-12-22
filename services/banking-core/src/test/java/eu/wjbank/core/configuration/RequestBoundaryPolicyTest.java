package eu.wjbank.core.configuration;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class RequestBoundaryPolicyTest {
    @Test void loopbackOnlyAndValidPorts(){
        for(String host:new String[]{"localhost","127.0.0.1:8088","localhost:65535"})assertTrue(RequestBoundaryPolicy.localHost(host));
        for(String host:new String[]{"localhost.evil.test","127.0.0.1:0","localhost:65536","localhost:3000,evil.test","localhost@evil.test","https://localhost"})assertFalse(RequestBoundaryPolicy.localHost(host));
        assertFalse(RequestBoundaryPolicy.localHost(null));
    }
    @Test void onlyUtf8Json(){
        for(String content:new String[]{"application/json","application/json; charset=UTF-8","application/json; charset=\"utf-8\""})assertTrue(RequestBoundaryPolicy.json(content));
        for(String content:new String[]{"application/xml","application/jsonx","application/json; charset=latin1","application/json; charset=\"utf-8","text/plain"})assertFalse(RequestBoundaryPolicy.json(content));
    }
}
