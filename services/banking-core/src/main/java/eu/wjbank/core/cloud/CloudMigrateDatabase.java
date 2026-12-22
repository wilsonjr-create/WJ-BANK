package eu.wjbank.core.cloud;

import org.flywaydb.core.Flyway;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;

/** Explicit one-shot role-separated migration. Never invoked by runtime startup. */
public final class CloudMigrateDatabase {
    private CloudMigrateDatabase() {}
    public static void main(String[] args) {
        if(args.length != 0) throw new IllegalArgumentException("Unexpected migration arguments");
        Map<String,String> env=System.getenv();
        CloudEnvironment.validate(env,true);
        if(!Files.isReadable(Path.of("/etc/secrets/supabase-ca.crt"))) throw new IllegalStateException("Missing Supabase CA");
        Flyway flyway=Flyway.configure().dataSource(env.get("WJBANK_DB_JDBC_URL"),env.get("WJBANK_DB_MIGRATOR_USER"),env.get("WJBANK_DB_MIGRATOR_PASSWORD"))
            .defaultSchema("bank").schemas("bank").createSchemas(false).cleanDisabled(true).baselineOnMigrate(false)
            .outOfOrder(false).validateOnMigrate(true).locations("classpath:db/migration").load();
        flyway.migrate();flyway.validate();
        System.out.println("PASS | Cloud migration validated");
    }
}
