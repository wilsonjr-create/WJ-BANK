package eu.wjbank.core.identity;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Instant;
import org.springframework.dao.DataAccessException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

// Central check for every authenticated banking request, before controller authorization.
public final class CredentialEpochFilter extends OncePerRequestFilter {
    private final AuthSecurityService identities;
    private final LocalIdentityRateLimiter limits;
    public CredentialEpochFilter(AuthSecurityService identities,LocalIdentityRateLimiter limits){this.identities=identities;this.limits=limits;}
    @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain) throws ServletException,IOException {
        var auth=SecurityContextHolder.getContext().getAuthentication();
        // CSRF bootstrap may be obtained even by an expired browser; the actual operation is denied.
        if(auth!=null&&auth.getPrincipal() instanceof IdentityPrincipal owner&&!"/api/v1/auth/csrf".equals(request.getRequestURI())){
            if(!limits.authenticatedRequest(owner.scopeId())){response.setHeader("Retry-After","60");reject(response,429,"TRY_LATER");return;}
            String code;
            try{code=owner.isActive(Instant.now())?identities.sessionStatus(owner):"SESSION_EXPIRED";}
            catch(DataAccessException unavailable){reject(response,503,"BANKING_UNAVAILABLE");return;}
            if(!"ACTIVE".equals(code)){
                var session=request.getSession(false);
                if(session!=null)try{session.invalidate();}catch(IllegalStateException ignored){}
                SecurityContextHolder.clearContext();
                response.addHeader("Set-Cookie","WJBANK_SESSION=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict");
                reject(response,401,switch(code==null?"":code){case "SESSION_EXPIRED","SESSION_REVOKED"->code;default->"SCOPE_INACTIVE";});
                return;
            }
        }
        chain.doFilter(request,response);
    }
    private static void reject(HttpServletResponse response,int status,String code)throws IOException{
        response.setStatus(status);response.setContentType("application/json");response.setHeader("Cache-Control","no-store");
        response.getWriter().write("{\"code\":\""+code+"\"}");
    }
}
