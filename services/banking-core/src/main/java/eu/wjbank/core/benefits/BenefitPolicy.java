package eu.wjbank.core.benefits;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.Set;
import java.util.UUID;

public final class BenefitPolicy {
    private static final Set<String> OFFERS=Set.of("WJ-CAF","WJ-RST","WJ-MOB","WJ-BOK","WJ-DIG","WJ-LNG","WJ-BAG","WJ-WEL");
    private BenefitPolicy(){}
    public record Claim(String kind,String period){}
    public record Redeem(String key,String offerCode,String points,String period){}
    public record Use(String id){}
    public record ClaimCommand(String kind,LocalDate period){}
    public record RedeemCommand(UUID key,String offerCode,int points,LocalDate period){}
    private static IllegalArgumentException invalid(){return new IllegalArgumentException("INVALID_BENEFIT");}
    private static LocalDate period(String text){
        if(text==null||!text.matches("[0-9]{4}-[0-9]{2}"))throw invalid();
        try{var month=YearMonth.parse(text);if(month.getYear()<2000||month.getYear()>2100)throw invalid();return month.atDay(1);}
        catch(DateTimeParseException e){throw invalid();}
    }
    private static UUID id(String text){
        if(text==null||!text.matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))throw invalid();
        return UUID.fromString(text);
    }
    public static ClaimCommand claim(Claim x){
        if(x==null||x.kind()==null||!Set.of("WELCOME","MONTHLY").contains(x.kind()))throw invalid();
        if(x.kind().equals("WELCOME")){if(x.period()!=null)throw invalid();return new ClaimCommand(x.kind(),null);}
        return new ClaimCommand(x.kind(),period(x.period()));
    }
    public static RedeemCommand redeem(Redeem x){
        if(x==null||x.offerCode()==null||!OFFERS.contains(x.offerCode())||x.points()==null||!x.points().matches("[1-9][0-9]{0,5}"))throw invalid();
        int points=Integer.parseInt(x.points());if(points>100000)throw invalid();
        return new RedeemCommand(id(x.key()),x.offerCode(),points,period(x.period()));
    }
    public static UUID use(Use x){if(x==null)throw invalid();return id(x.id());}
}
