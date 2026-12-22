package eu.wjbank.core.recipients;

import eu.wjbank.core.identity.IdentityPrincipal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class RecipientService {
    private final JdbcTemplate jdbc;
    public RecipientService(JdbcTemplate jdbc) { this.jdbc=jdbc; }
    public boolean active(IdentityPrincipal identity) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT bank.recipient_owner_active(?)",Boolean.class,identity.scopeId()));
    }
    public String lookup(IdentityPrincipal identity,String query) {
        return jdbc.queryForObject("SELECT bank.lookup_recipient(?,?)",String.class,identity.scopeId(),query);
    }
    public List<Contact> list(IdentityPrincipal identity) {
        return jdbc.query("SELECT * FROM bank.list_recipients(?)",(rs,row)->new Contact(
            rs.getObject("contact_id",UUID.class),rs.getString("recipient_ref"),rs.getString("label"),
            rs.getBoolean("favorite"),rs.getBoolean("available"),rs.getInt("version")),identity.scopeId());
    }
    public String create(IdentityPrincipal identity,String ref,String label,boolean favorite) {
        return jdbc.queryForObject("SELECT bank.create_recipient(?,?,?,?)",String.class,identity.scopeId(),ref,label,favorite);
    }
    public String update(IdentityPrincipal identity,UUID id,int version,String label,boolean favorite) {
        return jdbc.queryForObject("SELECT bank.update_recipient(?,?,?,?,?)",String.class,identity.scopeId(),id,version,label,favorite);
    }
    public String delete(IdentityPrincipal identity,UUID id,int version) {
        return jdbc.queryForObject("SELECT bank.delete_recipient(?,?,?)",String.class,identity.scopeId(),id,version);
    }
    public Activity activity(IdentityPrincipal identity,UUID contactId) {
        var rows=jdbc.query("SELECT * FROM bank.recipient_activity(?,?)",(rs,row)->new ActivityRow(
            rs.getObject("transfer_id",UUID.class),rs.getObject("recorded_at",OffsetDateTime.class),rs.getString("amount_minor"),
            rs.getString("sent_minor"),rs.getString("received_minor"),rs.getLong("total_count")),identity.scopeId(),contactId);
        if(rows.isEmpty())return null;
        var first=rows.getFirst();
        var movements=rows.stream().filter(r->r.transferId()!=null)
            .map(r->new Movement(r.transferId(),r.recordedAt(),r.amountMinor())).toList();
        return new Activity(identity.scopeId(),contactId,first.sentMinor(),first.receivedMinor(),first.totalCount(),movements,true);
    }
    public record Contact(UUID id,String recipientRef,String label,boolean favorite,boolean available,int version) {}
    public record Directory(UUID scopeId,List<Contact> contacts,boolean simulated) {}
    public record Lookup(UUID scopeId,String recipientRef,boolean available,boolean simulated) {}
    public record Movement(UUID transferId,OffsetDateTime recordedAt,String amountMinor) {}
    public record Activity(UUID scopeId,UUID contactId,String sentMinor,String receivedMinor,long totalCount,List<Movement> movements,boolean simulated) {}
    private record ActivityRow(UUID transferId,OffsetDateTime recordedAt,String amountMinor,String sentMinor,String receivedMinor,long totalCount) {}
}
