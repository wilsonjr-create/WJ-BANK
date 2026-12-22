package eu.wjbank.core.configuration;

import eu.wjbank.core.cloud.CloudEnvironment;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import org.springframework.web.filter.OncePerRequestFilter;

/** Before session/CSRF processing. Only the Vercel BFF knows the service token. */
public final class CloudGatewayFilter extends OncePerRequestFilter {
    private final String host;
    private final byte[] expected;
    public CloudGatewayFilter(String host,String token){
        if(!CloudEnvironment.validHost(host)||!CloudEnvironment.validToken(token)) throw new IllegalStateException("Invalid cloud gateway configuration");
        this.host=host; this.expected=token.getBytes(StandardCharsets.US_ASCII);
    }
    boolean allowed(String requestHost,java.util.List<String> tokens){
        if(!host.equals(requestHost)||tokens.size()!=1||!CloudEnvironment.validToken(tokens.getFirst()))return false;
        return MessageDigest.isEqual(expected,tokens.getFirst().getBytes(StandardCharsets.US_ASCII));
    }
    @Override protected void doFilterInternal(HttpServletRequest req,HttpServletResponse res,FilterChain chain)throws ServletException,IOException{
        // Render's health checker needs only an anonymous, detail-free health response.
        if("GET".equals(req.getMethod())&&"/actuator/health".equals(req.getRequestURI())&&req.getQueryString()==null){chain.doFilter(req,res);return;}
        if(!allowed(req.getHeader("Host"),Collections.list(req.getHeaders("X-WJ-Service-Token")))||
                req.getHeader("Origin")!=null||req.getHeader("Sec-Fetch-Site")!=null){
            res.setStatus(403);res.setHeader("Cache-Control","no-store");res.setContentType("application/json");
            res.getWriter().write("{\"code\":\"SERVICE_REJECTED\"}");return;
        }
        chain.doFilter(req,res);
    }
}
