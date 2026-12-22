package eu.wjbank.core.identity;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Instant;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.util.WebUtils;

@RestController
@Profile({"local","cloud"})
@RequestMapping("/api/v1/auth")
public class DemoIdentityController {
    private final DemoIdentityService demos;
    private final RegisteredIdentityService registered;
    private final BankingSessionManager sessions;
    private final AuthSecurityService security;

    public DemoIdentityController(DemoIdentityService demos, RegisteredIdentityService registered,
                                  BankingSessionManager sessions, AuthSecurityService security) {
        this.demos = demos;
        this.registered = registered;
        this.sessions = sessions;
        this.security = security;
    }

    @GetMapping("/csrf")
    public ResponseEntity<?> csrf(CsrfToken token) {
        if (!security.admit("CSRF", null)) return limited();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(Map.of("headerName", token.getHeaderName(), "token", token.getToken()));
    }

    @PostMapping("/demo")
    public ResponseEntity<?> demo(HttpServletRequest request, HttpServletResponse response) {
        synchronized (WebUtils.getSessionMutex(request.getSession(true))) {
            IdentityPrincipal current = sessions.current(request);
            if (current instanceof DemoIdentity identity) return view(identity, HttpStatus.OK);
            if (current != null) return error(HttpStatus.CONFLICT, "LOGOUT_REQUIRED");
            if (!security.admit("DEMO", null)) return limited();
            DemoIdentity identity = demos.open();
            sessions.establish(identity, request, response);
            return view(identity, HttpStatus.CREATED);
        }
    }

    @PostMapping("/register")
    public ResponseEntity<?> register(@RequestBody Credentials supplied, HttpServletRequest request) {
        synchronized (WebUtils.getSessionMutex(request.getSession(true))) {
            if (sessions.current(request) != null) return error(HttpStatus.CONFLICT, "LOGOUT_REQUIRED");
            String username;
            String password;
            try {
                username = CredentialsPolicy.username(supplied.username());
                password = CredentialsPolicy.password(supplied.password());
            } catch (IllegalArgumentException e) {
                return error(HttpStatus.BAD_REQUEST, "INVALID_CREDENTIALS");
            }
            if (!security.admit("REGISTER", null)) return limited();
            try {
                registered.register(username, password);
                return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                        .body(Map.of("username", username, "kind", "REGISTERED"));
            } catch (DuplicateKeyException e) {
                security.event("REGISTER_REJECTED",null);
                return error(HttpStatus.CONFLICT, "USERNAME_UNAVAILABLE");
            }
        }
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@RequestBody Credentials supplied, HttpServletRequest request,
                                   HttpServletResponse response) {
        synchronized (WebUtils.getSessionMutex(request.getSession(true))) {
            if (sessions.current(request) != null) return error(HttpStatus.CONFLICT, "LOGOUT_REQUIRED");
            String username;
            String password;
            try {
                username = CredentialsPolicy.username(supplied.username());
                password = CredentialsPolicy.password(supplied.password());
            } catch (IllegalArgumentException e) {
                return error(HttpStatus.BAD_REQUEST, "INVALID_CREDENTIALS");
            }
            if (!security.admit("LOGIN", username)) return limited();
            var identity = registered.authenticate(username, password);
            if (identity.isEmpty()) return error(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS");
            sessions.establish(identity.get(), request, response);
            return view(identity.get(), HttpStatus.OK);
        }
    }

    @GetMapping("/session")
    public ResponseEntity<?> session(@AuthenticationPrincipal IdentityPrincipal identity,
                                     HttpServletRequest request) {
        if (identity == null || !identity.isActive(Instant.now())) {
            sessions.clear(request);
            return error(HttpStatus.UNAUTHORIZED, "SESSION_EXPIRED");
        }
        return view(identity, HttpStatus.OK);
    }

    private static ResponseEntity<?> view(IdentityPrincipal identity, HttpStatus status) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore())
                .body(new IdentityView(identity.scopeId().toString(), identity.kind(), identity.expiresAt()));
    }

    private static ResponseEntity<Map<String, String>> error(HttpStatus status, String code) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(Map.of("code", code));
    }

    private static ResponseEntity<Map<String, String>> limited() {
        return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS).header("Retry-After", "60")
                .cacheControl(CacheControl.noStore()).body(Map.of("code", "TRY_LATER"));
    }

    public record Credentials(String username, String password) {
        @Override public String toString() { return "Credentials[redacted]"; }
    }
    public record IdentityView(String scopeId, String kind, Instant expiresAt) {}
}
