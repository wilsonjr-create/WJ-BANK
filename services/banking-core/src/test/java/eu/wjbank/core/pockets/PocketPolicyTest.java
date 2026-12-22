package eu.wjbank.core.pockets;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class PocketPolicyTest {
    @Test void checksNameIconAndExactPositiveCents(){
        assertEquals("Família",PocketPolicy.name(" Família "));
        assertEquals("TRAVEL",PocketPolicy.icon("TRAVEL"));assertEquals(2501L,PocketPolicy.minor("2501"));
        for(String bad:new String[]{"0","-1","1.2","1e2","100000001","01"})assertThrows(IllegalArgumentException.class,()->PocketPolicy.minor(bad));
        assertThrows(IllegalArgumentException.class,()->PocketPolicy.name("a\u202eb"));
        assertThrows(IllegalArgumentException.class,()->PocketPolicy.name("x".repeat(65)));
        assertThrows(IllegalArgumentException.class,()->PocketPolicy.icon("UNKNOWN"));
    }
    @Test void checksScheduleAndDirection(){
        assertNull(PocketPolicy.schedule(null,null,null).due());
        assertEquals("2026-12-21",PocketPolicy.schedule("DAILY","100","2026-12-21").due().toString());
        assertThrows(IllegalArgumentException.class,()->PocketPolicy.schedule("WEEKLY","100","2026-02-30"));
        assertThrows(IllegalArgumentException.class,()->PocketPolicy.schedule(null,"100",null));
        assertThrows(IllegalArgumentException.class,()->PocketPolicy.direction("TRANSFER"));
    }
    @Test void checksMetadata(){
        assertThrows(IllegalArgumentException.class,()->PocketPolicy.id("1-2-3-4-5"));
        assertThrows(IllegalArgumentException.class,()->PocketPolicy.version(0));
        assertThrows(IllegalArgumentException.class,()->PocketPolicy.archive(null));
    }
}
