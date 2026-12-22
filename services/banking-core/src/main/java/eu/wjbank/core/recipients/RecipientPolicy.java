package eu.wjbank.core.recipients;

import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

public final class RecipientPolicy {
    private static final Pattern WJ_ID = Pattern.compile("wj-[0-9]{4}-[0-9]{4}-[0-9]{4}");
    private static final Pattern REF = Pattern.compile("WJ-SIM-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}");
    private static final Pattern UUID_PATTERN = Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private RecipientPolicy() {}
    private static IllegalArgumentException invalid() { return new IllegalArgumentException("INVALID_RECIPIENT"); }
    public static String query(String raw) {
        if (raw == null || raw.length() > 64) throw invalid();
        String lower=raw.strip().toLowerCase(Locale.ROOT);
        if (WJ_ID.matcher(lower).matches()) return lower;
        return reference(raw);
    }
    public static String reference(String raw) {
        if(raw==null||raw.length()>64) throw invalid();
        String ref=raw.strip().toUpperCase(Locale.ROOT);
        if(!REF.matcher(ref).matches()) throw invalid();
        return ref;
    }
    public static String label(String raw) {
        if(raw==null||raw.length()>128) throw invalid();
        String value=raw.strip();
        if(value.isBlank()||value.codePointCount(0,value.length())>64||
            value.codePoints().anyMatch(cp->Character.isISOControl(cp)||Character.getType(cp)==Character.FORMAT||Character.getType(cp)==Character.SURROGATE)) throw invalid();
        return value;
    }
    public static UUID id(String raw) {
        if(raw==null||!UUID_PATTERN.matcher(raw).matches()) throw invalid();
        return UUID.fromString(raw);
    }
    public static int version(Integer value) {
        if(value==null||value<1) throw invalid();
        return value;
    }
    public static boolean favorite(Boolean value) {
        if(value==null) throw invalid();
        return value;
    }
}
