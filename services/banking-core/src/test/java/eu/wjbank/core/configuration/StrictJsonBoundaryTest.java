package eu.wjbank.core.configuration;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class StrictJsonBoundaryTest {
    @Test void acceptsOnlySingleValidObject(){
        assertTrue(StrictJsonBoundary.validObject("{\"username\":\"alias\",\"password\":\"not-a-real-password\"}"));
        assertTrue(StrictJsonBoundary.validObject(" { \"left\":{\"name\":1},\"right\":{\"name\":2} } \n"));
        assertTrue(StrictJsonBoundary.validObject("{\"amountMinor\":\"1250\"}"));
        assertFalse(StrictJsonBoundary.validObject(""));
        assertFalse(StrictJsonBoundary.validObject("  "));
        assertFalse(StrictJsonBoundary.validObject("null"));
        assertFalse(StrictJsonBoundary.validObject("[]"));
        assertFalse(StrictJsonBoundary.validObject("{\"a\":1} {}"));
        assertFalse(StrictJsonBoundary.validObject("{\"a\":1,}"));
    }
    @Test void rejectsDuplicatePropertiesEvenNestedOrEscaped(){
        assertFalse(StrictJsonBoundary.validObject("{\"username\":\"one\",\"username\":\"two\"}"));
        assertFalse(StrictJsonBoundary.validObject("{\"input\":{\"x\":1,\"x\":2}}"));
        String escaped="{\"name\":1,\"n"+"\\"+"u0061me\":2}";
        assertFalse(StrictJsonBoundary.validObject(escaped));
    }
    @Test void complexityIsBounded(){
        assertFalse(StrictJsonBoundary.validObject("{\"a\":"+"[".repeat(30)+"1"+"]".repeat(30)+"}"));
        assertFalse(StrictJsonBoundary.validObject("{\""+ "x".repeat(200)+"\":1}"));
        assertFalse(StrictJsonBoundary.validObject("{\"n\":"+ "9".repeat(40)+"}"));
    }
}
