package eu.wjbank.core.investments;

import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class InvestmentService {
    private final JdbcTemplate jdbc;
    public InvestmentService(JdbcTemplate jdbc){this.jdbc=jdbc;}
    public boolean active(UUID scope){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT bank.pocket_owner_active(?)",Boolean.class,scope));}
    public String snapshot(UUID scope){return jdbc.queryForObject("SELECT bank.investment_snapshot(?)::text",String.class,scope);}
    public record Execution(String error,String json){}
    public Execution execute(UUID scope,InvestmentPolicy.Validated order){
        return jdbc.queryForObject("WITH result AS MATERIALIZED (SELECT bank.execute_investment(?,?,?,?,?,?::date,?) AS value) SELECT CASE WHEN jsonb_exists(value,'id') THEN NULL ELSE value->>'code' END AS error,value::text AS json FROM result",
            (rs,n)->new Execution(rs.getString("error"),rs.getString("json")),scope,order.key(),order.code(),order.side(),order.units(),order.day(),order.price());
    }
}
