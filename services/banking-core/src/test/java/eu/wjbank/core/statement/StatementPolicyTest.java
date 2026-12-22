package eu.wjbank.core.statement;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class StatementPolicyTest {
    private static StatementPolicy.Input input(String from,String to,String direction,String operation,String min,String max,String query,int offset,int limit,String asOf){
        return new StatementPolicy.Input(from,to,direction,operation,min,max,query,offset,limit,asOf);
    }
    @Test void validatesExactCentFiltersAndDates(){
        var q=StatementPolicy.validate(input("2026-12-01","2026-12-20","OUT","INTERNAL_TRANSFER","1","2501"," Família ",25,25,"2026-12-20T12:00:00Z"));
        assertEquals(1L,q.minMinor().longValue());assertEquals(2501L,q.maxMinor().longValue());assertEquals("Família",q.query());assertEquals(25,q.offset());
    }
    @Test void rejectsFaultyDatesDirectionsAndAmounts(){
        for(var bad:new StatementPolicy.Input[]{
            input("2026-02-30","","ALL","ALL","","","",0,25,null),
            input("2026-12-20","2026-12-01","ALL","ALL","","","",0,25,null),
            input("","","INVALID","ALL","","","",0,25,null),
            input("","","ALL","INVALID","","","",0,25,null),
            input("","","ALL","ALL","1.01","","",0,25,null),
            input("","","ALL","ALL","100","99","",0,25,null),
            input("","","ALL","ALL","","","a\u202eb",0,25,null),
            input("","","ALL","ALL","","","",0,25,"yesterday")})
            assertThrows(IllegalArgumentException.class,()->StatementPolicy.validate(bad));
    }
    @Test void boundsPaginationAndExport(){
        assertEquals(1000,StatementPolicy.validate(input("","","ALL","ALL","","","",0,1000,null)).limit());
        for(var bad:new StatementPolicy.Input[]{input("","","ALL","ALL","","","",-1,25,null),
            input("","","ALL","ALL","","","",25,1000,null),input("","","ALL","ALL","","","",0,1001,null),
            input("","","ALL","ALL","","","",1000001,25,null)})
            assertThrows(IllegalArgumentException.class,()->StatementPolicy.validate(bad));
    }
}
