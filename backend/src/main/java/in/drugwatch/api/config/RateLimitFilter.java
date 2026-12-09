package in.drugwatch.api.config;

import in.drugwatch.api.shared.PublicNotes;
import in.drugwatch.api.shared.RateLimiter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Rate-limits the public lookups (plan §15: "rate limiting on public endpoints").
 *
 * <p>It applies to the endpoints anybody can call without an account - the batch checker and the
 * drug, manufacturer and alert pages - because those are the ones a script can hammer. The
 * authenticated endpoints are limited by needing a token at all.
 *
 * <p><b>The caller is identified by the socket's remote address, not by {@code
 * X-Forwarded-For}.</b> That header is trivially forged, so trusting it here would hand every
 * caller a way to be a fresh IP on each request - a rate limit that an attacker opts out of is
 * worse than none, because it looks like protection.
 *
 * <p><b>One exception: the website's own server.</b> Every page a visitor opens is fetched by the
 * Next.js server on Vercel, so by remote address alone every website visitor would share
 * Vercel's budget, and a busy minute would lock all of them out at once (measured 2026-12-09:
 * the API does tell callers apart, but the website is one caller). So the website sends the
 * visitor's address in {@value #VISITOR_HEADER}, and proves it is the website with a shared
 * secret in {@value #WEBSITE_KEY_HEADER}. The address is trusted <b>only</b> with that secret:
 * without it, or with a wrong one, the header is ignored. Vercel sets the visitor address itself,
 * so a visitor cannot choose it either. No secret configured means no exception at all.
 */
@Component
public class RateLimitFilter extends OncePerRequestFilter {

    static final String VISITOR_HEADER = "X-DrugWatch-Visitor-IP";
    static final String WEBSITE_KEY_HEADER = "X-DrugWatch-Website-Key";

    private static final Duration WINDOW = Duration.ofMinutes(1);
    // Long enough that guessing it is hopeless; `openssl rand -hex 32` gives 64.
    private static final int MIN_KEY_LENGTH = 32;
    // An IPv4 or IPv6 literal, nothing else: it becomes part of a Redis key, so a free-form value
    // here would let the website (or a bug in it) write arbitrary keys.
    private static final Pattern IP_LITERAL = Pattern.compile("[0-9A-Fa-f.:]{2,45}");

    private final RateLimiter limiter;
    private final int perMinute;
    private final byte[] websiteKey; // empty = trust no visitor header from anyone

    RateLimitFilter(
            RateLimiter limiter,
            @Value("${drugwatch.rate-limit.per-minute:60}") int perMinute,
            @Value("${drugwatch.rate-limit.website-key:}") String websiteKey) {
        if (!websiteKey.isEmpty() && websiteKey.length() < MIN_KEY_LENGTH) {
            // Refuse to start rather than run with a key someone could guess.
            throw new IllegalStateException(
                    "WEBSITE_PROXY_KEY must be at least " + MIN_KEY_LENGTH + " characters, or unset");
        }
        this.limiter = limiter;
        this.perMinute = perMinute;
        this.websiteKey = websiteKey.getBytes(StandardCharsets.UTF_8);
    }

    /** Who this request is counted against: a website visitor, or else the connecting address. */
    String callerOf(HttpServletRequest request) {
        String visitor = request.getHeader(VISITOR_HEADER);
        if (visitor != null && isIpLiteral(visitor) && comesFromTheWebsite(request)) {
            return visitor;
        }
        return request.getRemoteAddr();
    }

    private boolean comesFromTheWebsite(HttpServletRequest request) {
        if (websiteKey.length == 0) {
            return false;
        }
        String presented = request.getHeader(WEBSITE_KEY_HEADER);
        // MessageDigest.isEqual takes the same time however many characters match, so the
        // response time gives away nothing about the key.
        return presented != null && MessageDigest.isEqual(websiteKey, presented.getBytes(StandardCharsets.UTF_8));
    }

    private static boolean isIpLiteral(String value) {
        return IP_LITERAL.matcher(value).matches() && (value.contains(".") || value.contains(":"));
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        return !(path.startsWith("/api/v1/batches/")
                || path.startsWith("/api/v1/drugs/")
                || path.startsWith("/api/v1/manufacturers/")
                || path.startsWith("/api/v1/alerts/")
                || path.startsWith("/api/v1/prices/")
                // Plan §9 step 10 names this one specifically: it mints a credential and makes an
                // outbound call to Superset per request, so it is the easiest endpoint here to
                // turn into a denial of service against a third service.
                || path.startsWith("/api/v1/dashboards"));
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        RateLimiter.Decision decision = limiter.check(callerOf(request), perMinute, WINDOW);

        // Sent on every response, allowed or not: a client that can see its own budget can slow
        // down on its own, which is better for both sides than being cut off at the limit.
        response.setHeader("X-RateLimit-Limit", String.valueOf(perMinute));
        response.setHeader("X-RateLimit-Remaining", String.valueOf(decision.remaining()));

        if (decision.allowed()) {
            chain.doFilter(request, response);
            return;
        }

        response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
        response.setHeader(
                HttpHeaders.RETRY_AFTER, String.valueOf(decision.retryAfter().toSeconds()));
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.getWriter().write("""
                        {"status":429,"error":"Too many requests. Please wait %d seconds and try again.",\
                        "detail":{"retryAfterSeconds":%d},"disclaimer":"%s"}""".formatted(
                        decision.retryAfter().toSeconds(), decision.retryAfter().toSeconds(), PublicNotes.DISCLAIMER));
    }
}
