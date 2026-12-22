package eu.wjbank.core.ledger;

import org.junit.jupiter.api.Test;

class LedgerContractTest {
    @Test
    void ledgerInvariants() {
        LedgerContractChecks.run();
    }
}
