package eu.wjbank.core.transfers;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class TransferPolicyTest {
    private static final String REF = "WJ-SIM-12345678-1234-1234-1234-123456789ABC";
    private static final String KEY = "12345678-1234-1234-1234-123456789abc";
    @Test void acceptsExactMinorUnits() {
        assertEquals(1, TransferPolicy.validate(REF,"1",KEY).minor());
        assertEquals(100_000_000L, TransferPolicy.validate(REF,"100000000",KEY).minor());
    }
    @Test void rejectsMalformedAmountsAndOutOfRangeValues() {
        for (String amount : new String[]{"0","-1","1.25","1e3","01","100000001","999999999999999999999999999"}) {
            assertThrows(IllegalArgumentException.class, () -> TransferPolicy.validate(REF,amount,KEY));
        }
    }
    @Test void rejectsNoncanonicalIdentitiesAndKeys() {
        assertThrows(IllegalArgumentException.class, () -> TransferPolicy.validate("IBAN","100",KEY));
        assertThrows(IllegalArgumentException.class, () -> TransferPolicy.validate(REF,"100","1-1-1-1-1"));
        assertThrows(IllegalArgumentException.class, () -> TransferPolicy.validate(REF,"100",null));
    }
}
