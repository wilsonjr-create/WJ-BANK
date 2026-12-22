package eu.wjbank.core.settings;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class SettingsPolicyTest {
    @Test void exactPreferences(){
        var body=new HashMap<String,Object>(Map.of("version",0,"displayName","  Nova  ","theme","dark","hideBalances",true));
        body.put("locale",null);
        assertEquals("Nova",SettingsPolicy.decodePreferences(body).displayName());
        body.put("version",1.25);
        assertThrows(IllegalArgumentException.class,()->SettingsPolicy.decodePreferences(body));
        body.put("version",0);
        body.put("scopeId","other");
        assertThrows(IllegalArgumentException.class,()->SettingsPolicy.decodePreferences(body));
        body.remove("scopeId");body.put("displayName","a\u202eb");
        assertThrows(IllegalArgumentException.class,()->SettingsPolicy.decodePreferences(body));
    }
    @Test void validatesPasswordsAndRedacts(){
        var request=SettingsPolicy.decodeSecurity(Map.of("currentPassword","test-current-password","newPassword","test-new-password"),true);
        assertFalse(request.toString().contains("test-current"));
        assertThrows(IllegalArgumentException.class,()->SettingsPolicy.decodeSecurity(Map.of("currentPassword","test-current-password","newPassword","test-current-password"),true));
        assertThrows(IllegalArgumentException.class,()->SettingsPolicy.decodeSecurity(Map.of("currentPassword","short"),false));
    }
}
