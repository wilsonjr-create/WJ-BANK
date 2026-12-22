package eu.wjbank.core.pockets;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class PocketService {
    private final JdbcTemplate jdbc;
    public PocketService(JdbcTemplate jdbc){this.jdbc=jdbc;}
    public DirectoryResult list(UUID scope){
        var rows=jdbc.query("SELECT * FROM bank.read_pockets(?)",(rs,n)->new DirectoryRow(
            rs.getString("result_code"),rs.getString("available_minor"),rs.getString("reserved_minor"),
            new Pocket(rs.getObject("pocket_id",UUID.class),rs.getString("name"),rs.getString("icon"),rs.getString("target_minor"),
                rs.getString("saved_minor"),rs.getInt("version"),rs.getBoolean("archived"),rs.getString("auto_frequency"),
                rs.getString("auto_minor"),rs.getObject("next_due",LocalDate.class),rs.getObject("last_run",OffsetDateTime.class),rs.getString("last_result"))),scope);
        if(rows.isEmpty())throw new IllegalStateException("Missing pocket directory result");
        var first=rows.getFirst();if(!"OK".equals(first.code()))return new DirectoryResult(first.code(),null);
        return new DirectoryResult("OK",new Directory(scope,"EUR",true,first.availableMinor(),first.reservedMinor(),
            rows.stream().map(DirectoryRow::pocket).filter(p->p.id()!=null).toList()));
    }
    public String create(UUID scope,UUID id,String name,String icon,long target){
        return jdbc.queryForObject("SELECT bank.create_pocket(?,?,?,?,?)",String.class,scope,id,name,icon,target);
    }
    public String configure(UUID scope,UUID id,int version,String name,String icon,long target,boolean archive,PocketPolicy.Schedule schedule){
        return jdbc.queryForObject("SELECT bank.configure_pocket(?,?,?,?,?,?,?,?,?::bigint,?::date)",String.class,scope,id,version,name,icon,target,archive,schedule.frequency(),schedule.minor(),schedule.due());
    }
    public MoveResult move(UUID scope,UUID pocket,String direction,long minor,UUID key){
        return jdbc.queryForObject("SELECT * FROM bank.move_pocket(?,?,?,?,?)",(rs,n)->new MoveResult(rs.getString("result_code"),
            rs.getObject("movement_id",UUID.class),rs.getObject("journal_id",UUID.class),rs.getBoolean("replayed")),scope,pocket,direction,minor,key);
    }
    public boolean active(UUID scope){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT bank.pocket_owner_active(?)",Boolean.class,scope));}
    public History history(UUID scope,UUID pocket){
        var rows=jdbc.query("SELECT * FROM bank.pocket_history(?,?)",(rs,n)->new HistoryRow(rs.getLong("total_count"),
            new Movement(rs.getObject("movement_id",UUID.class),rs.getObject("journal_id",UUID.class),rs.getString("direction"),
                rs.getString("source"),rs.getString("amount_minor"),rs.getObject("recorded_at",OffsetDateTime.class))),scope,pocket);
        if(rows.isEmpty())return null;
        return new History(scope,pocket,rows.getFirst().count(),rows.stream().map(HistoryRow::movement).filter(m->m.id()!=null).toList(),true);
    }
    public List<UUID> due(){return jdbc.query("SELECT * FROM bank.due_pocket_ids()",(rs,n)->rs.getObject(1,UUID.class));}
    public String runDue(UUID id){return jdbc.queryForObject("SELECT bank.run_due_pocket(?)",String.class,id);}
    public record Pocket(UUID id,String name,String icon,String targetMinor,String savedMinor,int version,boolean archived,
                         String autoFrequency,String autoMinor,LocalDate nextDue,OffsetDateTime lastRun,String lastResult){}
    public record Directory(UUID scopeId,String currency,boolean simulated,String availableMinor,String reservedMinor,List<Pocket> pockets){}
    public record DirectoryResult(String code,Directory directory){}
    private record DirectoryRow(String code,String availableMinor,String reservedMinor,Pocket pocket){}
    public record MoveResult(String code,UUID movementId,UUID journalId,boolean replayed){}
    public record Movement(UUID id,UUID journalId,String direction,String source,String amountMinor,OffsetDateTime recordedAt){}
    public record History(UUID scopeId,UUID pocketId,long totalCount,List<Movement> movements,boolean simulated){}
    private record HistoryRow(long count,Movement movement){}
}
