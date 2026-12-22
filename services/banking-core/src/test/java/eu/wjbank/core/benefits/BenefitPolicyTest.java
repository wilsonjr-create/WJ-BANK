package eu.wjbank.core.benefits;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class BenefitPolicyTest {
    private static final String ID="11111111-1111-1111-1111-111111111111";
    @Test void validatesClaimsAndRedeemPayload(){
        assertNull(BenefitPolicy.claim(new BenefitPolicy.Claim("WELCOME",null)).period());
        assertEquals("2026-12-01",BenefitPolicy.claim(new BenefitPolicy.Claim("MONTHLY","2026-12")).period().toString());
        assertEquals(300,BenefitPolicy.redeem(new BenefitPolicy.Redeem(ID,"WJ-CAF","300","2026-12")).points());
        assertEquals(ID,BenefitPolicy.use(new BenefitPolicy.Use(ID)).toString());
    }
    @Test void rejectsMalformedPeriodsPointsAndIdentifiers(){
        for(var c:java.util.List.of(new BenefitPolicy.Claim("WELCOME","2026-12"),new BenefitPolicy.Claim("MONTHLY","2026-13"),new BenefitPolicy.Claim("OTHER","2026-12")))
            assertThrows(IllegalArgumentException.class,()->BenefitPolicy.claim(c));
        for(var r:java.util.List.of(new BenefitPolicy.Redeem(ID,"WJ-CAF","300.5","2026-12"),new BenefitPolicy.Redeem(ID,"WJ-CAF","0","2026-12"),
                new BenefitPolicy.Redeem(ID,"REAL-COUPON","300","2026-12"),new BenefitPolicy.Redeem("bad","WJ-CAF","300","2026-12"),
                new BenefitPolicy.Redeem(ID,"WJ-CAF","300","2026-02-30")))
            assertThrows(IllegalArgumentException.class,()->BenefitPolicy.redeem(r));
        assertThrows(IllegalArgumentException.class,()->BenefitPolicy.use(null));
    }
}
