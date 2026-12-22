package eu.wjbank.core.exchange;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
@Service
@Profile({"local","cloud"})
public class ExchangeService {
    private final JdbcTemplate jdbc;
    public ExchangeService(JdbcTemplate jdbc){this.jdbc=jdbc;}
    public boolean active(UUID scope){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT bank.pocket_owner_active(?)",Boolean.class,scope));}
    public String profile(UUID scope){return jdbc.queryForObject("SELECT bank.exchange_profile(?)::text",String.class,scope);}
    public String watch(UUID scope,String code,boolean favorite,String direction,BigDecimal threshold,int version){
        return jdbc.queryForObject("SELECT bank.save_exchange_watch(?,?,?,?,?::numeric,?)",String.class,scope,code,favorite,direction,threshold,version);
    }
    public String replay(UUID scope,UUID id,String source,String target,long minor){return jdbc.queryForObject("SELECT bank.exchange_simulation_replay(?,?,?,?,?)",String.class,scope,id,source,target,minor);}
    public String save(UUID scope,UUID id,String source,String target,long minor,LocalDate day,BigDecimal sourceRate,BigDecimal targetRate){
        return jdbc.queryForObject("SELECT bank.save_exchange_simulation(?,?,?,?,?,?::date,?::numeric,?::numeric)",String.class,scope,id,source,target,minor,day,sourceRate,targetRate);
    }
}
