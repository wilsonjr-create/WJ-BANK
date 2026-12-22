package eu.wjbank.core.exchange;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;

public final class EcbRates {
    private EcbRates(){}
    public static final List<String> CURRENCIES=List.of("USD","GBP","CHF","JPY","BRL","CAD","AUD","CNY","SEK","NOK","DKK","PLN");
    public static boolean supported(String code){return "EUR".equals(code)||CURRENCIES.contains(code);}
    public record Day(LocalDate day,Map<String,String> rates){}
    // The ECB CSV is quoted CSV, including optional CRLF, BOM and escaped quote fields.
    static List<List<String>> csv(String text){
        if(text.startsWith("\uFEFF"))text=text.substring(1);
        List<List<String>> rows=new ArrayList<>();List<String> row=new ArrayList<>();StringBuilder field=new StringBuilder();
        boolean quoted=false,closed=false;
        for(int i=0;i<text.length();i++){
            char ch=text.charAt(i);
            if(quoted){if(ch=='"'){if(i+1<text.length()&&text.charAt(i+1)=='"'){field.append('"');i++;}else{quoted=false;closed=true;}}else field.append(ch);continue;}
            if(ch=='"'){if(field.length()!=0||closed)throw new IllegalArgumentException("Malformed CSV");quoted=true;}
            else if(ch==','||ch=='\n'||ch=='\r'){
                row.add(field.toString());field.setLength(0);closed=false;
                if(ch!=','){if(ch=='\r'&&i+1<text.length()&&text.charAt(i+1)=='\n')i++;rows.add(List.copyOf(row));row.clear();}
            }else{if(closed)throw new IllegalArgumentException("Malformed CSV");field.append(ch);}
            if(rows.size()>10000||field.length()>50000||row.size()>100)throw new IllegalArgumentException("CSV bounds");
        }
        if(quoted)throw new IllegalArgumentException("Incomplete CSV");
        if(!row.isEmpty()||field.length()>0||closed){row.add(field.toString());rows.add(List.copyOf(row));}
        return rows;
    }
    public static List<Day> parse(String text,LocalDate from,LocalDate today){
        var rows=csv(text);if(rows.isEmpty())throw new IllegalArgumentException("Missing CSV");
        var headers=rows.getFirst();Map<String,Integer> columns=new HashMap<>();
        for(int i=0;i<headers.size();i++){if(columns.put(headers.get(i),i)!=null)throw new IllegalArgumentException("Duplicate CSV header");}
        for(String name:List.of("FREQ","CURRENCY","CURRENCY_DENOM","EXR_TYPE","EXR_SUFFIX","TIME_PERIOD","OBS_VALUE"))if(!columns.containsKey(name))throw new IllegalArgumentException("Missing column");
        TreeMap<LocalDate,Map<String,String>> byDate=new TreeMap<>();
        for(var row:rows.subList(1,rows.size())){
            if(row.size()==1&&row.getFirst().isBlank())continue;
            if(row.size()!=headers.size())throw new IllegalArgumentException("Invalid CSV row");
            String code=row.get(columns.get("CURRENCY")),value=row.get(columns.get("OBS_VALUE"));
            if(!CURRENCIES.contains(code)||!row.get(columns.get("FREQ")).equals("D")||!row.get(columns.get("CURRENCY_DENOM")).equals("EUR")
                ||!row.get(columns.get("EXR_TYPE")).equals("SP00")||!row.get(columns.get("EXR_SUFFIX")).equals("A"))throw new IllegalArgumentException("Unexpected series");
            if(value.isBlank())continue;
            LocalDate date=LocalDate.parse(row.get(columns.get("TIME_PERIOD")));
            if(date.isBefore(from)||date.isAfter(today)||!value.matches("[0-9]{1,7}(\\.[0-9]{1,8})?"))throw new IllegalArgumentException("Invalid observation");
            BigDecimal rate=new BigDecimal(value);
            if(rate.signum()<=0||rate.compareTo(BigDecimal.valueOf(1000000))>0)throw new IllegalArgumentException("Invalid rate");
            var rates=byDate.computeIfAbsent(date,d->new TreeMap<>());
            if(rates.putIfAbsent(code,rate.stripTrailingZeros().toPlainString())!=null)throw new IllegalArgumentException("Duplicate observation");
        }
        List<Day> result=new ArrayList<>();
        for(var entry:byDate.entrySet())if(entry.getValue().size()==CURRENCIES.size()){var rates=new TreeMap<>(entry.getValue());rates.put("EUR","1");result.add(new Day(entry.getKey(),Map.copyOf(rates)));}
        if(result.isEmpty())throw new IllegalArgumentException("No complete reference date");
        return List.copyOf(result);
    }
}
