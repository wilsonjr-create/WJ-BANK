package eu.wjbank.core.cloud;

import eu.wjbank.core.BankingCoreApplication;
import org.springframework.boot.SpringApplication;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Map;

/** Explicit cloud entry point: validate before Spring starts or opens a database connection. */
public final class CloudBankingCoreApplication {
    private CloudBankingCoreApplication() {}
    public static void main(String[] args) {
        if(args.length != 0) throw new IllegalArgumentException("Unexpected cloud arguments");
        Map<String,String> env=System.getenv();
        CloudEnvironment.validate(env,false);
        if(!Files.isReadable(Path.of("/etc/secrets/supabase-ca.crt"))) throw new IllegalStateException("Missing Supabase CA");
        verifyRuntimeRole(env);
        System.setProperty("spring.profiles.active","cloud");
        SpringApplication.run(BankingCoreApplication.class);
    }
    private static void verifyRuntimeRole(Map<String,String> env) {
        DriverManager.setLoginTimeout(10);
        String check = """
            SELECT current_user='wjbank_app' AND NOT rolsuper AND NOT rolcreaterole
              AND NOT rolcreatedb AND NOT rolbypassrls AND NOT rolreplication
              AND NOT has_database_privilege(current_user,current_database(),'TEMP,CREATE')
              AND NOT has_schema_privilege(current_user,'public','CREATE')
              AND has_schema_privilege(current_user,'bank','USAGE')
              AND NOT has_schema_privilege(current_user,'bank','CREATE')
              AND NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='bank'
                AND has_table_privilege(current_user,format('%I.%I',schemaname,tablename),
                  'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
              AND NOT EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname<>current_user
                AND pg_has_role(current_user,r.oid,'MEMBER'))
              AND NOT EXISTS (SELECT 1 FROM (VALUES ('anon'),('authenticated'),('service_role')) AS exposed(role)
                WHERE has_schema_privilege(role,'bank','USAGE'))
              AND EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='bank' AND tablename='auth_security_event')
            FROM pg_roles WHERE rolname=current_user
            """;
        try(var connection=DriverManager.getConnection(env.get("WJBANK_DB_JDBC_URL"),
                env.get("WJBANK_DB_APP_USER"),env.get("WJBANK_DB_APP_PASSWORD"));
            var statement=connection.createStatement()) {
            statement.setQueryTimeout(10);
            try(var result=statement.executeQuery(check)){
                if(!result.next()||!result.getBoolean(1))throw new IllegalStateException("Cloud runtime privileges rejected");
            }
        } catch(SQLException e) {
            // Never expose JDBC endpoint, credentials or SQL details in public platform logs.
            throw new IllegalStateException("Cloud runtime database validation failed");
        }
    }
}
