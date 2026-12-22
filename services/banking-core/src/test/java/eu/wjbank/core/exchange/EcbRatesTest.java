package eu.wjbank.core.exchange;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class EcbRatesTest {
    private static final LocalDate TODAY=LocalDate.of(2026,12,21);
    private static final String HEADER="FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE\n";
    private static String line(String code,LocalDate day,String rate){return "D,"+code+",EUR,SP00,A,"+day+","+rate+"\n";}
    private static String full(LocalDate day){var b=new StringBuilder();for(String code:EcbRates.CURRENCIES)b.append(line(code,day,code.equals("JPY")?"170.25":"1.2000"));return b.toString();}
    @Test void parsesCompleteDatesAndNoInventedObservations(){
        var points=EcbRates.parse(HEADER+full(TODAY.minusDays(3))+line("USD",TODAY,"1.3"),TODAY.minusDays(370),TODAY);
        assertEquals(1,points.size());assertEquals(TODAY.minusDays(3),points.getFirst().day());assertEquals("1",points.getFirst().rates().get("EUR"));assertEquals("1.2",points.getFirst().rates().get("USD"));assertEquals("170.25",points.getFirst().rates().get("JPY"));
    }
    @Test void rejectsMalformedAndDuplicateData(){
        for(String data:List.of(HEADER+line("USD",TODAY,"1.3"),HEADER+full(TODAY)+line("USD",TODAY,"2"),HEADER+full(TODAY.plusDays(1)),HEADER+full(TODAY).replace("1.2000","NaN"),HEADER+full(TODAY).replace("1.2000","0"),HEADER+full(TODAY).replace("SP00","FAKE")))assertThrows(IllegalArgumentException.class,()->EcbRates.parse(data,TODAY.minusDays(370),TODAY));
    }
    @Test void unavailableAndStaleReferencesAreNotUsable(){
        assertFalse(ExchangeMarket.usable(new ExchangeMarket.Snapshot(List.of(),null,true),TODAY));
        for(int age:new int[]{7,8}){var points=EcbRates.parse(HEADER+full(TODAY.minusDays(age)),TODAY.minusDays(370),TODAY);assertEquals(age==7,ExchangeMarket.usable(new ExchangeMarket.Snapshot(points,Instant.now(),true),TODAY));}
    }
}
