package eu.wjbank.core.identity;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Pattern;

public final class CredentialsPolicy {
    private static final Pattern USERNAME = Pattern.compile("[a-z0-9][a-z0-9._-]{3,31}");
    private CredentialsPolicy() {}

    public static String username(String raw) {
        if (raw == null || raw.length() > 64) throw new IllegalArgumentException("INVALID_CREDENTIALS");
        String normalized = raw.strip().toLowerCase(Locale.ROOT);
        if (!USERNAME.matcher(normalized).matches()) throw new IllegalArgumentException("INVALID_CREDENTIALS");
        return normalized;
    }

    public static String password(String raw) {
        if (raw == null || raw.length() > 72 || raw.codePointCount(0, raw.length()) < 12
                || raw.indexOf('\0') >= 0 || raw.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new IllegalArgumentException("INVALID_CREDENTIALS");
        }
        return raw;
    }
}
