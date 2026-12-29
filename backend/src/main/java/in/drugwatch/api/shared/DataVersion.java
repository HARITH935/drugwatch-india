package in.drugwatch.api.shared;

import java.time.Duration;
import java.time.Instant;
import javax.sql.DataSource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Which version of the warehouse the API is serving: the newest alert month in it, plus the
 * identity of the gold table that holds it - e.g. {@code 2026-10.48213}.
 *
 * <p>Used in every cache key, so publishing gold invalidates the cache by itself. Nothing has to
 * remember to flush anything.
 *
 * <p><b>Why the table's identity too.</b> The month alone only changes when a NEW month arrives.
 * A republish within the same month - a fix, like the 2026-12-07 brand change - kept the month,
 * so the old answers stayed cached for up to 6 hours. The number after the dot is the table's
 * OID, Postgres's internal id for it. {@code publish_gold.sh} (and {@code dbt build} locally)
 * drop and recreate every gold table, and a recreated table gets a new OID - so every publish
 * is a new version, whether or not the month moved. Chosen over a "built at" column written by
 * dbt because it needs no change to the pipeline or the gold contract: it is true of any rebuild
 * by construction, including one done by hand.
 *
 * <p>The value itself is held for an hour ({@code drugwatch.cache.version-hold}). Without a hold,
 * every cached lookup would run a {@code max(alert_month)} query first. It was a minute until
 * December 2026: the uptime monitor loads the home page every five minutes, so each visit found
 * the hold expired, queried the database, and kept it from ever sleeping - until Neon's free
 * monthly quota ran out and the site went down.
 *
 * <p><b>What the hour costs.</b> After a publish, an answer cached just before it can still be
 * served: a batch check for up to 30 minutes (its own lifetime in {@code CacheConfig}), a medicine
 * or company page for up to an hour. Anything not already cached reads the new data at once. Gold
 * is published about once a month; restarting the API ends the hold immediately.
 *
 * <p>Tests set it to zero: otherwise one test's freshly inserted alert month leaks into the next
 * test's cache keys.
 */
@Component
public class DataVersion {

    private static final String UNKNOWN = "none";

    private final JdbcClient jdbc;
    private final Duration heldFor;
    private volatile String current = null;
    private volatile Instant readAt = Instant.EPOCH;

    DataVersion(
            DataSource dataSource,
            @org.springframework.beans.factory.annotation.Value("${drugwatch.cache.version-hold}") Duration heldFor) {
        this.jdbc = JdbcClient.create(dataSource);
        this.heldFor = heldFor;
    }

    /** The newest alert month and the fact table's OID, e.g. {@code 2026-10.48213}. */
    public String current() {
        Instant now = Instant.now();
        String held = current;
        if (held != null && readAt.plus(heldFor).isAfter(now)) {
            return held;
        }
        String fresh;
        try {
            // regclass turns the table's name into its OID; reading it needs no extra privilege.
            fresh = jdbc.sql("""
                            SELECT coalesce(max(alert_month), 'none')
                                   || '.' || 'gold.fact_nsq_sample'::regclass::oid
                            FROM gold.fact_nsq_sample
                            """).query(String.class).single();
        } catch (RuntimeException unavailable) {
            // If the warehouse cannot be reached, keep serving the last known version rather than
            // changing every cache key at once - which would stampede the database at the moment
            // it is already unhappy.
            return held != null ? held : UNKNOWN;
        }
        current = fresh;
        readAt = now;
        return fresh;
    }
}
