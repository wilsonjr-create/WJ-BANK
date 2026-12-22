package eu.wjbank.core.investments;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class InvestmentPolicyTest {
    private static final String ID="11111111-1111-1111-1111-111111111111";
    private InvestmentPolicy.Order order(String code,String side,String units,String date,String price){
        return new InvestmentPolicy.Order(ID,code,side,units,date,price);
    }
    @Test void validatesExactOrder(){
        var p=InvestmentPolicy.validate(order("SIM-GLB","BUY","10","2026-12-21","10000"));
        assertEquals(10,p.units());assertEquals(10000,p.price());assertEquals("SIM-GLB",p.code());
    }
    @Test void rejectsInvalidDatesAssetsDecimalsAndLimits(){
        for(var o:java.util.List.of(order("REAL-ASSET","BUY","1","2026-12-21","100"),order("SIM-GLB","BAD","1","2026-12-21","100"),
                order("SIM-GLB","BUY","1.5","2026-12-21","100"),order("SIM-GLB","BUY","0","2026-12-21","100"),
                order("SIM-GLB","SELL","10001","2026-12-21","100"),order("SIM-GLB","BUY","100","2026-02-30","100"),
                order("SIM-GLB","BUY","10000","2026-12-21","10001"),order("SIM-GLB","BUY","1","2026-12-21","0.01")))
            assertThrows(IllegalArgumentException.class,()->InvestmentPolicy.validate(o));
        assertThrows(IllegalArgumentException.class,()->InvestmentPolicy.validate(null));
    }
}
