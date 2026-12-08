package in.drugwatch.api.config;

import in.drugwatch.api.auth.domain.AccessTokens;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.web.SecurityFilterChain;

/**
 * Who may call what.
 *
 * <p>Two principles, both of which the tests check rather than assume:
 *
 * <ul>
 *   <li><b>Public things are listed; everything else needs a token.</b> The default is deny, so a
 *       new endpoint is protected until somebody deliberately opens it. The opposite default -
 *       "permit unless listed" - ships an unprotected endpoint the first time somebody forgets.
 *   <li><b>No sessions.</b> The API is stateless; a token is presented on every request. That is
 *       also why CSRF protection is off: there is no cookie for a browser to send automatically,
 *       so there is nothing for a cross-site request to ride on.
 * </ul>
 */
@Configuration
public class SecurityConfig {

    @Bean
    SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
        http.csrf(csrf -> csrf.disable())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(requests -> requests
                        // The CDSCO data, and the dashboard guest tokens that open a window onto
                        // it, need an account with a CONFIRMED email (ADR 0022). Confirmed, not
                        // just logged in: anyone can register with an invented address, so an
                        // unconfirmed token proves nothing about who is reading.
                        .requestMatchers(HttpMethod.GET, "/api/v1/batches/**", "/api/v1/drugs/**")
                        .hasAuthority("SCOPE_" + AccessTokens.VERIFIED_SCOPE)
                        .requestMatchers(HttpMethod.GET, "/api/v1/manufacturers/**", "/api/v1/alerts/**")
                        .hasAuthority("SCOPE_" + AccessTokens.VERIFIED_SCOPE)
                        // Jan Aushadhi prices (ADR 0023): PMBI's data, same rule as CDSCO's.
                        .requestMatchers(HttpMethod.GET, "/api/v1/prices/**")
                        .hasAuthority("SCOPE_" + AccessTokens.VERIFIED_SCOPE)
                        .requestMatchers("/api/v1/dashboards", "/api/v1/dashboards/**")
                        .hasAuthority("SCOPE_" + AccessTokens.VERIFIED_SCOPE)
                        // Registering, logging in, refreshing and verifying an email all happen
                        // before there is a token to present.
                        .requestMatchers("/api/v1/auth/**")
                        .permitAll()
                        .requestMatchers("/actuator/health")
                        .permitAll()
                        // The API's own documentation. Public because the API is: a document
                        // describing endpoints that anybody may call leaks nothing, and locking
                        // it would only mean nobody finds out how to call them.
                        .requestMatchers(HttpMethod.GET, "/v3/api-docs", "/v3/api-docs/**")
                        .permitAll()
                        .requestMatchers(HttpMethod.GET, "/swagger-ui.html", "/swagger-ui/**")
                        .permitAll()
                        // Everything else, including the watchlist and anything added later.
                        .anyRequest()
                        .authenticated())
                .oauth2ResourceServer(oauth2 -> oauth2.jwt(jwt -> {}));
        return http.build();
    }

    /**
     * BCrypt (plan §15). Deliberately slow, so that guessing a human-chosen password costs the
     * attacker time per attempt - the opposite of what is wanted for a random token.
     */
    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    JwtDecoder jwtDecoder(@Value("${drugwatch.auth.jwt-secret}") String secret) {
        return NimbusJwtDecoder.withSecretKey(new SecretKeySpec(secret.getBytes(), "HmacSHA256"))
                .macAlgorithm(MacAlgorithm.HS256)
                .build();
    }
}
