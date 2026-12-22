package eu.wjbank.core.statement;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.Set;

public final class StatementPolicy {
    private static final Set<String> DIRECTIONS=Set.of("ALL","IN","OUT");
    private static final Set<String> OPERATIONS=Set.of("ALL","OPENING_FUNDING","SIMULATION_FUNDING","INTERNAL_TRANSFER","REVERSAL","POCKET_DEPOSIT","POCKET_WITHDRAWAL","INVESTMENT_BUY","INVESTMENT_SELL");
    private StatementPolicy() {}
    public record Input(String from,String to,String direction,String operation,String minMinor,String maxMinor,
                        String query,Integer offset,Integer limit,String asOf) {}
    public record Query(LocalDate from,LocalDate to,String direction,String operation,Long minMinor,Long maxMinor,
                        String query,int offset,int limit,OffsetDateTime asOf) {}
    private static IllegalArgumentException invalid(){return new IllegalArgumentException("INVALID_STATEMENT_FILTER");}
    private static LocalDate date(String v){
        if(v==null||v.isEmpty())return null;
        if(!v.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))throw invalid();
        try{var d=LocalDate.parse(v);if(d.getYear()<2000||d.getYear()>2100)throw invalid();return d;}catch(DateTimeParseException e){throw invalid();}
    }
    private static Long amount(String v){
        if(v==null||v.isEmpty())return null;
        if(!v.matches("0|[1-9][0-9]{0,13}"))throw invalid();
        long n=Long.parseLong(v);if(n>10_000_000_000_000L)throw invalid();return n;
    }
    public static Query validate(Input input){
        if(input==null)throw invalid();
        var from=date(input.from());var to=date(input.to());var min=amount(input.minMinor());var max=amount(input.maxMinor());
        String search=input.query()==null?"":input.query().strip();
        if(search.length()>100||search.codePoints().anyMatch(cp->Character.isISOControl(cp)||Character.getType(cp)==Character.FORMAT||Character.getType(cp)==Character.SURROGATE))throw invalid();
        if(input.direction()==null||!DIRECTIONS.contains(input.direction())||input.operation()==null||!OPERATIONS.contains(input.operation())||
            input.offset()==null||input.offset()<0||input.offset()>1_000_000||input.limit()==null||!Set.of(25,50,1000).contains(input.limit())||
            (input.limit()==1000&&input.offset()!=0)||(from!=null&&to!=null&&from.isAfter(to))||(min!=null&&max!=null&&min>max))throw invalid();
        OffsetDateTime asOf=null;
        if(input.asOf()!=null&&!input.asOf().isEmpty()){
            if(input.asOf().length()>40)throw invalid();
            try{asOf=OffsetDateTime.parse(input.asOf());if(asOf.getYear()<2000||asOf.getYear()>2100)throw invalid();}catch(DateTimeParseException e){throw invalid();}
        }
        return new Query(from,to,input.direction(),input.operation(),min,max,search,input.offset(),input.limit(),asOf);
    }
}
