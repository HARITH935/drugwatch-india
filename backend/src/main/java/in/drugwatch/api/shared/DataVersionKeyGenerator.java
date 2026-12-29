package in.drugwatch.api.shared;

import java.lang.reflect.Method;
import java.util.Arrays;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.info.BuildProperties;
import org.springframework.cache.interceptor.KeyGenerator;
import org.springframework.stereotype.Component;

/**
 * Builds cache keys that include the data's version AND the code's version.
 *
 * <p>So {@code drugPages::2026-10.48213:b1796648400:page:[abc123]} rather than {@code
 * drugPages::abc123}. When gold is republished ({@link DataVersion}) or a new build of this API is
 * deployed, every key changes and the old entries are simply never asked for again, expiring on
 * their own TTL. Invalidation is a property of the key rather than a job somebody has to run - and
 * the failure mode that matters, serving an old answer as current, is limited to the hour {@link
 * DataVersion} holds its value.
 *
 * <p><b>Why the build.</b> A cached answer is JSON written by the code that cached it. When a
 * deploy changes what an answer contains (2026-12-07: drug pages gained {@code brandNames}), an
 * entry cached by the previous build lacks the new field, and the website reading it could break.
 * The build time comes from {@code META-INF/build-info.properties}, which the Spring Boot Maven
 * plugin writes on every build (pom.xml), so each image deployed starts with fresh keys. Without
 * that file (e.g. a run straight from an IDE) the stamp is {@code dev}.
 */
@Component("dataVersionKeyGenerator")
public class DataVersionKeyGenerator implements KeyGenerator {

    private final DataVersion version;
    private final String build;

    DataVersionKeyGenerator(DataVersion version, ObjectProvider<BuildProperties> buildProperties) {
        this.version = version;
        // ObjectProvider: BuildProperties exists only when build-info.properties does.
        BuildProperties properties = buildProperties.getIfAvailable();
        this.build = properties != null && properties.getTime() != null
                ? "b" + properties.getTime().getEpochSecond()
                : "dev";
    }

    @Override
    public Object generate(Object target, Method method, Object... params) {
        return version.current() + ":" + build + ":" + method.getName() + ":" + Arrays.deepToString(params);
    }

    /** The code's part of every key, e.g. {@code b1796648400}. */
    public String build() {
        return build;
    }
}
