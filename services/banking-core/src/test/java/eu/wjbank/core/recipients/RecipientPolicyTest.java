package eu.wjbank.core.recipients;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
class RecipientPolicyTest {
    private static final String REF="WJ-SIM-AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA";
    @Test void exactIdentifiersOnly(){
        assertEquals("wj-1234-5678-9012",RecipientPolicy.query(" WJ-1234-5678-9012 "));
        assertEquals(REF,RecipientPolicy.query(REF.toLowerCase(java.util.Locale.ROOT)));
        for(String invalid:new String[]{"wj-1234","%", "alice", "WJ-SIM-foo","wj-1234-5678-9012*"}) assertThrows(IllegalArgumentException.class,()->RecipientPolicy.query(invalid));
    }
    @Test void boundedLabelsWithoutControls(){
        assertEquals("Família",RecipientPolicy.label(" Família "));
        assertEquals("界".repeat(64),RecipientPolicy.label("界".repeat(64)));
        for(String invalid:new String[]{"", " ", "x".repeat(65), "a\u0000b","a\u202eb","a\nb"}) assertThrows(IllegalArgumentException.class,()->RecipientPolicy.label(invalid));
        assertThrows(IllegalArgumentException.class,()->RecipientPolicy.label(null));
    }
    @Test void strictMetadata(){
        assertEquals(1,RecipientPolicy.version(1));assertFalse(RecipientPolicy.favorite(false));
        assertThrows(IllegalArgumentException.class,()->RecipientPolicy.version(0));
        assertThrows(IllegalArgumentException.class,()->RecipientPolicy.favorite(null));
        assertThrows(IllegalArgumentException.class,()->RecipientPolicy.id("1-2-3-4-5"));
    }
}
