package in.drugwatch.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.zaxxer.hikari.HikariDataSource;
import java.io.IOException;
import java.sql.SQLException;
import java.time.Duration;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureRestTestClient;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.client.RestTestClient;

/**
 * The production database is allowed to sleep while nobody is using the site.
 *
 * <p>December 2026: the batch checker went down because Neon had used up its free monthly quota
 * and refused every connection. Neon stops counting only after five quiet minutes, and it never
 * got them: the uptime monitors call the health check and the home page every five minutes, both
 * reached the database, and the connection pool pinged it every two minutes on top.
 *
 * <p>So these tests make the monitors' two requests against an empty connection pool and check it
 * is still empty afterwards. A request that opened no connection cannot have woken the database.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureRestTestClient
@Import(TestDatabase.class)
@Sql("classpath:db/gold-fixture.sql")
class DatabaseSleepTest {

    /** Neon's free plan suspends the database after this long without activity; not adjustable. */
    private static final Duration NEON_SLEEPS_AFTER = Duration.ofMinutes(5);

    @Autowired
    RestTestClient client;

    @Autowired
    DataSource dataSource;

    private HikariDataSource pool;

    /**
     * Uses the hold production uses. The suite's own setting is zero (application.properties), which
     * would hide exactly the setting under test - so this reads it from application.yaml instead.
     */
    @DynamicPropertySource
    static void productionVersionHold(DynamicPropertyRegistry registry) {
        registry.add(
                "drugwatch.cache.version-hold", () -> productionVersionHold().toString());
    }

    private static Duration productionVersionHold() {
        try {
            Object hold = new YamlPropertySourceLoader()
                    .load("production", new ClassPathResource("application.yaml"))
                    .getFirst()
                    .getProperty("drugwatch.cache.version-hold");
            assertThat(hold)
                    .as("drugwatch.cache.version-hold in application.yaml")
                    .isNotNull();
            return Duration.parse(hold.toString());
        } catch (IOException unreadable) {
            throw new IllegalStateException(unreadable);
        }
    }

    @BeforeEach
    void findThePool() throws SQLException {
        pool = dataSource.unwrap(HikariDataSource.class);
    }

    /** Closes every connection, and fails if the pool insists on opening new ones by itself. */
    private void emptyThePool() {
        await().atMost(Duration.ofSeconds(5)).untilAsserted(() -> {
            pool.getHikariPoolMXBean().softEvictConnections();
            assertThat(pool.getHikariPoolMXBean().getTotalConnections()).isZero();
        });
    }

    private void get(String path) {
        client.get().uri(path).exchange().expectStatus().isOk();
    }

    @Test
    void the_uptime_monitors_health_check_does_not_touch_the_database() {
        emptyThePool();

        get("/actuator/health");

        assertThat(pool.getHikariPoolMXBean().getTotalConnections()).isZero();
    }

    @Test
    void a_repeat_visit_to_the_home_page_does_not_touch_the_database() {
        get("/api/v1/alerts/latest"); // the one call the home page makes; this first one may read it

        // Retried because a cache entry reaches Redis a few milliseconds after the answer does (see
        // CachingTest.awaitCached). With a hold of zero no retry helps: every visit opens one.
        await().atMost(Duration.ofSeconds(10)).untilAsserted(() -> {
            emptyThePool();
            get("/api/v1/alerts/latest");
            assertThat(pool.getHikariPoolMXBean().getTotalConnections()).isZero();
        });
    }

    @Test
    void idle_connections_close_well_before_the_database_would_sleep() {
        assertThat(pool.getMinimumIdle()).as("connections kept open for nobody").isZero();
        assertThat(pool.getKeepaliveTime()).as("pings on idle connections").isZero();
        assertThat(Duration.ofMillis(pool.getIdleTimeout()))
                .isPositive() // zero means "never close"
                .isLessThan(NEON_SLEEPS_AFTER);
    }

    @Test
    void the_data_version_is_held_far_longer_than_the_monitors_interval() {
        // Every re-read costs about five minutes of database time. At one a minute, or one per
        // monitor visit, it never sleeps; at one an hour it is awake about two hours a day.
        assertThat(productionVersionHold()).isGreaterThanOrEqualTo(Duration.ofMinutes(30));
    }
}
