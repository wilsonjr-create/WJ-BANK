package eu.wjbank.core.goals;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class GoalService {
    private final JdbcTemplate jdbc;
    public GoalService(JdbcTemplate jdbc){this.jdbc=jdbc;}
    public boolean active(UUID scope){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT bank.pocket_owner_active(?)",Boolean.class,scope));}
    public Directory list(UUID scope){
        var goals=jdbc.query("SELECT * FROM bank.read_goals(?)",(r,n)->new Goal(r.getObject("pocket_id",UUID.class),r.getString("name"),r.getString("icon"),
            r.getString("target_minor"),r.getString("saved_minor"),r.getInt("pocket_version"),r.getBoolean("pocket_archived"),r.getObject("start_day",LocalDate.class),
            r.getString("baseline_minor"),r.getObject("deadline",LocalDate.class),r.getString("priority"),r.getString("monthly_minor"),r.getInt("version"),
            r.getBoolean("archived"),r.getString("auto_frequency"),r.getString("auto_minor"),r.getObject("next_due",LocalDate.class)),scope);
        return new Directory(scope,"EUR",true,LocalDate.now(ZoneOffset.UTC),goals);
    }
    public String save(UUID scope,UUID pocket,int version,int pocketVersion,long target,LocalDate deadline,String priority,long monthly,boolean archive){
        return jdbc.queryForObject("SELECT bank.save_goal(?,?,?,?,?,?::date,?,?,?)",String.class,scope,pocket,version,pocketVersion,target,deadline,priority,monthly,archive);
    }
    public History history(UUID scope,UUID pocket){
        if(list(scope).goals().stream().noneMatch(g->g.pocketId().equals(pocket)))return null;
        var points=jdbc.query("SELECT * FROM bank.goal_history(?,?)",(r,n)->new Point(r.getObject("day",LocalDate.class),r.getString("saved_minor")),scope,pocket);
        return new History(scope,pocket,true,points);
    }
    public record Goal(UUID pocketId,String name,String icon,String targetMinor,String savedMinor,int pocketVersion,boolean pocketArchived,
        LocalDate startDay,String baselineMinor,LocalDate deadline,String priority,String monthlyMinor,int version,boolean archived,
        String autoFrequency,String autoMinor,LocalDate nextDue){}
    public record Directory(UUID scopeId,String currency,boolean simulated,LocalDate asOf,List<Goal> goals){}
    public record Point(LocalDate day,String savedMinor){}
    public record History(UUID scopeId,UUID pocketId,boolean simulated,List<Point> points){}
}
