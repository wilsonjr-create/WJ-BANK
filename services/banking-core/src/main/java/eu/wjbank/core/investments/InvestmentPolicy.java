package eu.wjbank.core.investments;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Set;
import java.util.UUID;

public final class InvestmentPolicy {
    private static final Set<String> ASSETS=Set.of("SIM-GLB","SIM-EUR","SIM-BND","SIM-TEC","SIM-GLD","SIM-LIQ");
    private InvestmentPolicy(){}
    public record Order(String key,String code,String side,String units,String quoteDay,String priceMinor){}
    public record Validated(UUID key,String code,String side,int units,LocalDate day,long price){}
    private static IllegalArgumentException invalid(){return new IllegalArgumentException("INVALID_INVESTMENT");}
    public static Validated validate(Order order){
        if(order==null||order.key()==null||!order.key().matches("[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}")
           ||order.code()==null||!ASSETS.contains(order.code())||order.side()==null||!Set.of("BUY","SELL").contains(order.side())
           ||order.units()==null||!order.units().matches("[1-9][0-9]{0,4}")||order.priceMinor()==null||!order.priceMinor().matches("[1-9][0-9]{0,6}")
           ||order.quoteDay()==null||!order.quoteDay().matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))throw invalid();
        int units=Integer.parseInt(order.units());long price=Long.parseLong(order.priceMinor());
        if(units>10000||price>1000000||price*units>100000000)throw invalid();
        try{return new Validated(UUID.fromString(order.key()),order.code(),order.side(),units,LocalDate.parse(order.quoteDay()),price);}
        catch(DateTimeParseException ex){throw invalid();}
    }
}
