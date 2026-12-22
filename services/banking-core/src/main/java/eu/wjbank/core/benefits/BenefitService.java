package eu.wjbank.core.benefits;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class BenefitService {
    private final JdbcTemplate jdbc;
    public BenefitService(JdbcTemplate jdbc){this.jdbc=jdbc;}
    public boolean active(UUID scope){return Boolean.TRUE.equals(jdbc.queryForObject("SELECT bank.pocket_owner_active(?)",Boolean.class,scope));}
    public String snapshot(UUID scope){return jdbc.queryForObject("SELECT bank.benefit_snapshot(?)::text",String.class,scope);}
    public record Result(String error,String json){}
    private Result execute(String trustedSql,Object... args){
        return jdbc.queryForObject(trustedSql,(rs,n)->new Result(rs.getString("error"),rs.getString("json")),args);
    }
    public Result claim(UUID scope,BenefitPolicy.ClaimCommand x){
        return execute("WITH r AS MATERIALIZED (SELECT bank.claim_benefit_points(?,?,?::date) AS v) SELECT v->>'error' AS error,v::text AS json FROM r",scope,x.kind(),x.period());
    }
    public Result redeem(UUID scope,BenefitPolicy.RedeemCommand x){
        return execute("WITH r AS MATERIALIZED (SELECT bank.redeem_benefit(?,?,?,?,?::date) AS v) SELECT v->>'error' AS error,v::text AS json FROM r",scope,x.key(),x.offerCode(),x.points(),x.period());
    }
    public Result use(UUID scope,UUID id){
        return execute("WITH r AS MATERIALIZED (SELECT bank.use_benefit(?,?) AS v) SELECT v->>'error' AS error,v::text AS json FROM r",scope,id);
    }
}
