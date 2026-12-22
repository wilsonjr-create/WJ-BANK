package eu.wjbank.core.settings;
import eu.wjbank.core.identity.IdentityPrincipal;
import eu.wjbank.core.identity.RegisteredIdentity;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class SettingsService {
    private final JdbcTemplate jdbc;
    private final PasswordEncoder passwords;
    public SettingsService(JdbcTemplate jdbc,PasswordEncoder passwords){this.jdbc=jdbc;this.passwords=passwords;}
    public boolean active(UUID scope){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT bank.pocket_owner_active(?)",Boolean.class,scope));}
    public String snapshot(UUID scope){return jdbc.queryForObject("SELECT bank.settings_snapshot(?)::text",String.class,scope);}
    public record Result(String error,String json){}
    public Result save(IdentityPrincipal owner,SettingsPolicy.Preferences p){
        Long epoch=owner instanceof RegisteredIdentity i?i.credentialEpoch():null;
        return jdbc.queryForObject("WITH r AS MATERIALIZED (SELECT bank.save_customer_settings(?,?,?,?,?,?,?) AS v) SELECT v->>'error' AS error,v::text AS json FROM r",
          (rs,n)->new Result(rs.getString("error"),rs.getString("json")),owner.scopeId(),epoch,p.version(),p.displayName(),p.locale(),p.theme(),p.hideBalances());
    }
    public String security(RegisteredIdentity owner,SettingsPolicy.SecurityRequest p,boolean change){
        String old=jdbc.queryForObject("SELECT bank.settings_credential(?,?)",String.class,owner.scopeId(),owner.credentialEpoch());
        if(old==null)return "SESSION_REVOKED";
        if(!passwords.matches(p.currentPassword(),old))return "CURRENT_PASSWORD_INVALID";
        String next=change?passwords.encode(p.newPassword()):null;
        return jdbc.queryForObject("SELECT bank.rotate_customer_credentials(?,?,?,?,?)",String.class,owner.scopeId(),owner.credentialEpoch(),old,next,change?"PASSWORD_CHANGED":"SESSIONS_REVOKED");
    }
}
