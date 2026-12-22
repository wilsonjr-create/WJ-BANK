package eu.wjbank.core.configuration;

import jakarta.servlet.http.HttpServletResponse;
import eu.wjbank.core.identity.AuthSecurityService;
import eu.wjbank.core.identity.LocalIdentityRateLimiter;
import eu.wjbank.core.identity.CredentialEpochFilter;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.web.context.SecurityContextHolderFilter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;
import org.springframework.web.util.HttpSessionMutexListener;

@Configuration
public class BankingSecurityConfiguration {
    @Bean
    HttpSessionSecurityContextRepository bankingSecurityContextRepository() {
        return new HttpSessionSecurityContextRepository();
    }

    @Bean
    HttpSessionCsrfTokenRepository bankingCsrfTokenRepository() {
        return new HttpSessionCsrfTokenRepository();
    }

    @Bean
    HttpSessionMutexListener bankingSessionMutexListener() {
        return new HttpSessionMutexListener();
    }

    @Bean
    PasswordEncoder bankingPasswordEncoder() {
        return new BCryptPasswordEncoder(12);
    }

    // There are deliberately no default framework users.
    @Bean
    UserDetailsService bankingUsers() {
        return new InMemoryUserDetailsManager();
    }

    @Bean
    SecurityFilterChain bankingSecurityChain(
            HttpSecurity http,
            HttpSessionSecurityContextRepository contexts,
            HttpSessionCsrfTokenRepository csrfTokens,ObjectProvider<AuthSecurityService> registered,ObjectProvider<LocalIdentityRateLimiter> limits,
            ObjectProvider<MeterRegistry> metrics,
            @Value("${wjbank.monitoring.enabled:false}") boolean monitoring,
            @Value("${wjbank.monitoring.token:}") String monitoringToken,
            @Value("${wjbank.cloud.enabled:false}") boolean cloud,
            @Value("${wjbank.cloud.host:}") String cloudHost,
            @Value("${wjbank.cloud.service-token:}") String serviceToken) throws Exception {
        if(cloud){
            if(monitoring)throw new IllegalStateException("Public cloud metrics are not permitted");
            http.addFilterBefore(new CloudGatewayFilter(cloudHost,serviceToken),SecurityContextHolderFilter.class);
        }
        if (monitoring) {
            if (!MonitoringAccess.validToken(monitoringToken)) throw new IllegalStateException("Monitoring token is missing or invalid");
            http.addFilterBefore(new BankingMetricsFilter(metrics.getObject()), SecurityContextHolderFilter.class);
        }
        registered.ifAvailable(service -> http.addFilterBefore(new CredentialEpochFilter(service,limits.getObject()),CsrfFilter.class));
        http.addFilterBefore(new RequestBoundaryFilter(cloud?cloudHost:null),CsrfFilter.class);
        return http
                .securityContext(security -> security.securityContextRepository(contexts)
                        .requireExplicitSave(true))
                .csrf(csrf -> csrf.csrfTokenRepository(csrfTokens))
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint((request, response, failure) ->
                                response.setStatus(HttpServletResponse.SC_UNAUTHORIZED))
                        .accessDeniedHandler((request, response, failure) ->
                                response.setStatus(HttpServletResponse.SC_FORBIDDEN)))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.GET, "/actuator/health").permitAll()
                        .requestMatchers(HttpMethod.GET, "/actuator/prometheus").access((authentication, context) ->
                                new AuthorizationDecision(monitoring && MonitoringAccess.allowed(monitoringToken, context.getRequest())))
                        .requestMatchers(HttpMethod.GET, "/api/v1/auth/csrf").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/demo").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/register", "/api/v1/auth/login").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/auth/session").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.GET, "/api/v1/accounts/primary").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/accounts/primary").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/transfers").hasRole("REGISTERED")
                        .requestMatchers(HttpMethod.GET, "/api/v1/recipients").hasRole("REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/recipients/lookup", "/api/v1/recipients/create",
                                "/api/v1/recipients/update", "/api/v1/recipients/delete", "/api/v1/recipients/history").hasRole("REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/accounts/primary/statement/query").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.GET, "/api/v1/accounts/primary/statement").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.GET, "/api/v1/accounts/primary/simulation-funding").hasRole("REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/accounts/primary/simulation-funding").hasRole("REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/settings/profile", "/api/v1/settings/save").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/settings/password", "/api/v1/settings/revoke").hasRole("REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/benefits/profile", "/api/v1/benefits/claim", "/api/v1/benefits/redeem", "/api/v1/benefits/use").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/investments/portfolio", "/api/v1/investments/order").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/exchange/market", "/api/v1/exchange/profile", "/api/v1/exchange/watch", "/api/v1/exchange/simulate").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/spending/query", "/api/v1/spending/classify", "/api/v1/spending/budget").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.GET, "/api/v1/goals").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/goals/save", "/api/v1/goals/history").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.GET, "/api/v1/pockets").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.POST, "/api/v1/pockets/create", "/api/v1/pockets/configure", "/api/v1/pockets/move", "/api/v1/pockets/history").hasAnyRole("DEMO", "REGISTERED")
                        .requestMatchers(HttpMethod.GET, "/api/v1/dashboard").hasAnyRole("DEMO", "REGISTERED")
                        .anyRequest().denyAll())
                .logout(logout -> logout.logoutUrl("/api/v1/auth/logout")
                        .invalidateHttpSession(true)
                        .clearAuthentication(true)
                        .deleteCookies("WJBANK_SESSION")
                        .logoutSuccessHandler((request, response, authentication) ->
                                response.setStatus(HttpServletResponse.SC_NO_CONTENT)))
                .build();
    }
}
