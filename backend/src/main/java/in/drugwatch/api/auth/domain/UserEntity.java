package in.drugwatch.api.auth.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/**
 * An account.
 *
 * <p>Package-private, like the repository: nothing outside {@code auth} should hold a user row, or
 * the password hash travels wherever that object goes. Other features get the user id.
 */
@Entity
@Table(name = "users")
class UserEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /** Always lower-case. The database CHECK enforces it; this keeps Java from trying otherwise. */
    @Column(nullable = false, unique = true)
    private String email;

    /** Null for an account that has only ever used Google (ADR 0025). */
    @Column(name = "password_hash")
    private String passwordHash;

    /** Google's id for this person (the ID token's {@code sub}), once they have used Google. */
    @Column(name = "google_subject", unique = true)
    private String googleSubject;

    @Column(nullable = false)
    private String role = "USER";

    /** Decision E: nothing is ever emailed to an address that has not confirmed itself. */
    @Column(name = "email_verified", nullable = false)
    private boolean emailVerified = false;

    @Column(name = "created_at", nullable = false, insertable = false, updatable = false)
    private Instant createdAt;

    protected UserEntity() {}

    UserEntity(String email, String passwordHash) {
        this.email = email;
        this.passwordHash = passwordHash;
    }

    /** A new account made by "Continue with Google": no password, and Google confirmed the email. */
    static UserEntity fromGoogle(String email, String googleSubject) {
        UserEntity user = new UserEntity(email, null);
        user.googleSubject = googleSubject;
        user.emailVerified = true;
        return user;
    }

    Long getId() {
        return id;
    }

    String getEmail() {
        return email;
    }

    String getPasswordHash() {
        return passwordHash;
    }

    String getGoogleSubject() {
        return googleSubject;
    }

    String getRole() {
        return role;
    }

    boolean isEmailVerified() {
        return emailVerified;
    }

    void markEmailVerified() {
        this.emailVerified = true;
    }

    /**
     * Join a Google account to this one (same email, ADR 0025). Google has just proved the person
     * owns the address, so the address counts as confirmed from now on.
     *
     * <p>If the address was NOT confirmed before, the password is removed. Whoever set it never
     * proved they own the address - it may be somebody who registered a stranger's email first,
     * waiting for the real owner to arrive. Keeping that password would hand them the owner's
     * account ("pre-account takeover"). An owner who wants a password can register it later.
     */
    void linkGoogle(String subject) {
        if (!emailVerified) {
            passwordHash = null;
        }
        googleSubject = subject;
        emailVerified = true;
    }
}
