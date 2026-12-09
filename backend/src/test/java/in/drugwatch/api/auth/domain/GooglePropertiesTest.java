package in.drugwatch.api.auth.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Configuration;

/** Audit fix T3: a wrong Google return address is caught at startup, not by every visitor. */
class GooglePropertiesTest {

    private static GoogleProperties on(String redirectUri) {
        return new GoogleProperties("id.apps.googleusercontent.com", "secret", redirectUri, null, null);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "https://drugwatch-india.vercel.app/api/auth/google/callback",
                "http://localhost:3100/api/auth/google/callback",
                "http://127.0.0.1:3101/api/auth/google/callback"
            })
    void accepts_the_website_address_plus_the_callback_path(String redirectUri) {
        assertThat(on(redirectUri).enabled()).isTrue();
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"   "})
    void refuses_a_missing_address_while_google_is_on(String redirectUri) {
        assertThatThrownBy(() -> on(redirectUri))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("GOOGLE_REDIRECT_URI")
                .hasMessageEndingWith("Got: nothing");
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "https://drugwatch-india.vercel.app/api/auth/google/callback/", // trailing slash
                "https://drugwatch-india.vercel.app/api/auth/google/callback ", // trailing space
                "https://drugwatch-india.vercel.app/auth/google/callback", // wrong path
                "https://drugwatch-india.vercel.app", // no path
                "http://drugwatch-india.vercel.app/api/auth/google/callback", // http, not local
                "https://drugwatch-india.vercel.app/api/auth/google/callback?x=1", // query
                "drugwatch-india.vercel.app/api/auth/google/callback" // no scheme
            })
    void refuses_an_address_google_would_not_match(String redirectUri) {
        assertThatThrownBy(() -> on(redirectUri))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("GOOGLE_REDIRECT_URI")
                .hasMessageContaining(GoogleProperties.CALLBACK_PATH);
    }

    @Test
    void checks_nothing_while_google_is_off() {
        // Both unset (CI), or only the public id (the shared local .env): off, so not checked.
        assertThat(new GoogleProperties(null, null, null, null, null).enabled()).isFalse();
        assertThat(new GoogleProperties("id.apps.googleusercontent.com", "", "", null, null).enabled())
                .isFalse();
    }

    @Configuration
    @EnableConfigurationProperties(GoogleProperties.class)
    static class OnlyGoogleSettings {}

    @Test
    void the_application_refuses_to_start_and_says_which_setting_is_wrong() {
        // The real path: Spring binds the settings at startup, and the check stops the context.
        new ApplicationContextRunner()
                .withUserConfiguration(OnlyGoogleSettings.class)
                .withPropertyValues(
                        "drugwatch.google.client-id=id.apps.googleusercontent.com",
                        "drugwatch.google.client-secret=secret",
                        "drugwatch.google.redirect-uri=")
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(context.getStartupFailure()).rootCause().hasMessageContaining("GOOGLE_REDIRECT_URI");
                });
    }
}
