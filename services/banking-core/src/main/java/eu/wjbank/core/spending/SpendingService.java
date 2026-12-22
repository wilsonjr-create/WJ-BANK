package eu.wjbank.core.spending;

import java.time.LocalDate;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class SpendingService {
    private final JdbcTemplate jdbc;
    public SpendingService(JdbcTemplate jdbc){this.jdbc=jdbc;}
    public boolean active(UUID scope){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT bank.pocket_owner_active(?)",Boolean.class,scope));}
    public String query(UUID scope,LocalDate month,String filter,String search,int offset,int limit){
        return jdbc.queryForObject("SELECT bank.query_spending(?,?::date,?,?,?,?)::text",String.class,scope,month,filter,search,offset,limit);
    }
    public String classify(UUID scope,UUID journal,String category,int version){
        return jdbc.queryForObject("SELECT bank.save_spending_category(?,?,?,?)",String.class,scope,journal,category,version);
    }
    public String budget(UUID scope,LocalDate month,String category,long limit,int version){
        return jdbc.queryForObject("SELECT bank.save_spending_budget(?,?::date,?,?,?)",String.class,scope,month,category,limit,version);
    }
}
