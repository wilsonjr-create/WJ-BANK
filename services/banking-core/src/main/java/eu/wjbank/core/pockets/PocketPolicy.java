package eu.wjbank.core.pockets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Set;
import java.util.UUID;
public final class PocketPolicy {
    private static final Set<String> ICONS=Set.of("RESERVE","TRAVEL","HOME","CAR","STUDY","GIFT","OTHER");
    private static final Set<String> FREQUENCIES=Set.of("DAILY","WEEKLY","MONTHLY");
    private PocketPolicy(){}
    private static IllegalArgumentException invalid(){return new IllegalArgumentException("INVALID_POCKET");}
    public static UUID id(String value){if(value==null||!value.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))throw invalid();return UUID.fromString(value);}
    public static String name(String value){
        if(value==null||value.length()>128)throw invalid();
        var label=value.strip();
        if(label.isBlank()||label.codePointCount(0,label.length())>64||label.codePoints().anyMatch(c->Character.isISOControl(c)||Character.getType(c)==Character.FORMAT||Character.getType(c)==Character.SURROGATE))throw invalid();
        return label;
    }
    public static String icon(String value){if(value==null||!ICONS.contains(value))throw invalid();return value;}
    public static long minor(String value){if(value==null||!value.matches("[1-9][0-9]{0,8}"))throw invalid();long n=Long.parseLong(value);if(n>100_000_000L)throw invalid();return n;}
    public static int version(Integer value){if(value==null||value<1)throw invalid();return value;}
    public static boolean archive(Boolean value){if(value==null)throw invalid();return value;}
    public static String direction(String value){if(!"DEPOSIT".equals(value)&&!"WITHDRAW".equals(value))throw invalid();return value;}
    public static Schedule schedule(String frequency,String minor,String due){
        if(frequency==null){if(minor!=null||due!=null)throw invalid();return new Schedule(null,null,null);}
        if(!FREQUENCIES.contains(frequency)||due==null||!due.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))throw invalid();
        try{var day=LocalDate.parse(due);if(day.getYear()<2000||day.getYear()>2101)throw invalid();return new Schedule(frequency,minor(minor),day);}catch(DateTimeParseException e){throw invalid();}
    }
    public record Schedule(String frequency,Long minor,LocalDate due){}
}
