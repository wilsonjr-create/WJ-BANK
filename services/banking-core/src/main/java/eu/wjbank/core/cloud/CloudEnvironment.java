package eu.wjbank.core.cloud;

import java.util.Map;

/** Strict server-side configuration for the dedicated Render/Supabase simulation. */
public final class CloudEnvironment {
    private CloudEnvironment() {}
    private static final String CERT = "/etc/secrets/supabase-ca.crt";
    private static final String REF = "[a-z0-9]{20}";
    public static boolean validHost(String host) {
        return host != null && host.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.onrender\\.com");
    }
    public static boolean validToken(String token) {
        return token != null && token.matches("[a-f0-9]{64}") && !token.matches("([a-f0-9])\\1+");
    }
    public static boolean validDatabase(String url, String user, boolean migration) {
        if (url == null || user == null) return false;
        String role = migration ? "wjbank_migrator" : "wjbank_app";
        String suffix = ":5432/postgres?sslmode=verify-full&sslrootcert=" + CERT;
        if (!url.startsWith("jdbc:postgresql://") || !url.endsWith(suffix)) return false;
        String host = url.substring("jdbc:postgresql://".length(), url.length() - suffix.length());
        if (host.matches("db\\." + REF + "\\.supabase\\.co")) return role.equals(user);
        return host.matches("[a-z0-9-]+\\.pooler\\.supabase\\.com") && user.matches(role + "\\." + REF);
    }
    public static String required(Map<String,String> e, String key) {
        String value = e.get(key);
        if(value == null || value.isBlank() || value.length()>4096) throw new IllegalStateException("Missing/invalid cloud setting: " + key);
        return value;
    }
    public static void validate(Map<String,String> env, boolean migration) {
        String user = required(env, migration ? "WJBANK_DB_MIGRATOR_USER" : "WJBANK_DB_APP_USER");
        String password = required(env, migration ? "WJBANK_DB_MIGRATOR_PASSWORD" : "WJBANK_DB_APP_PASSWORD");
        if (!validDatabase(required(env,"WJBANK_DB_JDBC_URL"), user, migration)) throw new IllegalStateException("Invalid Supabase JDBC endpoint/role");
        if (password.length()<32) throw new IllegalStateException("Database credential too short");
        if(!migration) {
            if(env.containsKey("WJBANK_DB_MIGRATOR_PASSWORD") || env.containsKey("WJBANK_DB_MIGRATOR_USER")) throw new IllegalStateException("Migration credentials must not reach runtime");
            if(!validHost(required(env,"WJBANK_CLOUD_HOST")) || !validToken(required(env,"WJBANK_SERVICE_TOKEN"))) throw new IllegalStateException("Invalid service boundary");
            String port=env.getOrDefault("PORT","10000");
            if(!port.matches("[0-9]{1,5}") || Integer.parseInt(port)<1024 || Integer.parseInt(port)>65535) throw new IllegalStateException("Invalid HTTP port");
        }else if(env.containsKey("WJBANK_DB_APP_PASSWORD")||env.containsKey("WJBANK_SERVICE_TOKEN")) throw new IllegalStateException("Unneeded runtime credentials in migration process");
    }
}
