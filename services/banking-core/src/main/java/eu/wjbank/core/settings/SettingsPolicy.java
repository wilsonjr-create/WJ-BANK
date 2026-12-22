package eu.wjbank.core.settings;
import eu.wjbank.core.identity.CredentialsPolicy;
import java.util.Set;
import java.util.Map;

public final class SettingsPolicy {
    private static final Set<String> LOCALES=Set.of("en-GB","pt-PT","es-ES","ar-SA","zh-CN","ja-JP","ko-KR","zh-TW","it-IT");
    private SettingsPolicy(){}
    public record Preferences(Long version,String displayName,String locale,String theme,Boolean hideBalances){}
    public record SecurityRequest(String currentPassword,String newPassword){
        @Override public String toString(){return "SecurityRequest[redacted]";}
    }
    public static Preferences decodePreferences(Map<String,Object> body){
        if(body==null||!body.keySet().equals(Set.of("version","displayName","locale","theme","hideBalances")))throw invalid();
        Object version=body.get("version"),name=body.get("displayName"),locale=body.get("locale"),theme=body.get("theme"),hide=body.get("hideBalances");
        if(!(version instanceof Integer||version instanceof Long)||!(name instanceof String)||!(hide instanceof Boolean)||locale!=null&&!(locale instanceof String)||theme!=null&&!(theme instanceof String))throw invalid();
        return preferences(new Preferences(((Number)version).longValue(),(String)name,(String)locale,(String)theme,(Boolean)hide));
    }
    public static SecurityRequest decodeSecurity(Map<String,Object> body,boolean change){
        if(body==null||!body.keySet().equals(change?Set.of("currentPassword","newPassword"):Set.of("currentPassword")))throw invalid();
        if(!(body.get("currentPassword") instanceof String)||change&&!(body.get("newPassword") instanceof String))throw invalid();
        return security(new SecurityRequest((String)body.get("currentPassword"),(String)body.get("newPassword")),change);
    }
    public static Preferences preferences(Preferences p){
        if(p==null||p.version()==null||p.version()<0||p.version()>=9007199254740991L||p.displayName()==null||p.hideBalances()==null
           ||p.locale()!=null&&!LOCALES.contains(p.locale())||p.theme()!=null&&!Set.of("dark","light").contains(p.theme()))throw invalid();
        String name=p.displayName().strip();
        if(name.codePointCount(0,name.length())>48||name.codePoints().anyMatch(cp->Character.isISOControl(cp)||Character.getType(cp)==Character.FORMAT))throw invalid();
        return new Preferences(p.version(),name,p.locale(),p.theme(),p.hideBalances());
    }
    public static SecurityRequest security(SecurityRequest p,boolean change){
        if(p==null)throw invalid();
        String current=CredentialsPolicy.password(p.currentPassword());
        String next=change?CredentialsPolicy.password(p.newPassword()):null;
        if(change&&current.equals(next)||!change&&p.newPassword()!=null)throw invalid();
        return new SecurityRequest(current,next);
    }
    private static IllegalArgumentException invalid(){return new IllegalArgumentException("INVALID_SETTINGS");}
}
