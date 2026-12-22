package eu.wjbank.core.infrastructure;

import java.nio.file.Files;
import java.nio.file.Path;
import org.flywaydb.core.Flyway;

/** Dedicated one-shot migration process; does not start HTTP or run as the app role. */
public final class MigrateDatabase {
    private MigrateDatabase() {}
    public static void main(String[] args) throws Exception {
        if (args.length != 0) throw new IllegalArgumentException("Unexpected migration arguments");
        String password = Files.readString(Path.of("/run/secrets/migrator_password")).strip();
        if (!password.matches("[a-f0-9]{64}")) throw new IllegalStateException("Invalid migration credential");
        Flyway flyway = Flyway.configure()
                .dataSource("jdbc:postgresql://postgres:5432/wjbank", "wjbank_migrator", password)
                .defaultSchema("bank").schemas("bank").createSchemas(false)
                .cleanDisabled(true).baselineOnMigrate(false).outOfOrder(false)
                .validateOnMigrate(true).locations("classpath:db/migration").load();
        flyway.migrate();
        flyway.validate();
        System.out.println("PASS | Isolated migration validated");
    }
}
