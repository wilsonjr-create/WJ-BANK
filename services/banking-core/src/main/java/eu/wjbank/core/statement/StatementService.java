package eu.wjbank.core.statement;

import eu.wjbank.core.identity.IdentityPrincipal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@Profile({"local","cloud"})
public class StatementService {
    private final JdbcTemplate jdbc;
    public StatementService(JdbcTemplate jdbc){this.jdbc=jdbc;}
    public Result query(IdentityPrincipal identity,StatementPolicy.Query q){
        var rows=jdbc.query("SELECT * FROM bank.query_primary_statement(?,?::date,?::date,?, ?,?::bigint,?::bigint,?, ?,?,?::timestamptz)",
            (rs,n)->new Row(rs.getString("result_code"),rs.getObject("as_of",OffsetDateTime.class),rs.getString("account_ref"),
              rs.getString("balance_minor"),rs.getLong("total_count"),rs.getString("incoming_minor"),rs.getString("outgoing_minor"),
              rs.getString("net_minor"),new Movement(rs.getObject("journal_id",UUID.class),rs.getString("operation_type"),
                  rs.getString("amount_minor"),rs.getObject("recorded_at",OffsetDateTime.class),rs.getObject("transfer_id",UUID.class),
                  rs.getString("counterpart_ref"),rs.getString("contact_label"))),
            identity.scopeId(),q.from(),q.to(),q.direction(),q.operation(),q.minMinor(),q.maxMinor(),q.query(),q.offset(),q.limit(),q.asOf());
        if(rows.isEmpty())return new Result("INVALID_STATEMENT_FILTER",null);
        var first=rows.getFirst();
        if(!"OK".equals(first.code()))return new Result(first.code(),null);
        var movements=rows.stream().map(Row::movement).filter(r->r.journalId()!=null).toList();
        return new Result("OK",new Page(identity.scopeId(),first.asOf(),first.accountRef(),"EUR",true,q.offset(),q.limit(),
            first.totalCount(),first.balanceMinor(),first.incomingMinor(),first.outgoingMinor(),first.netMinor(),movements));
    }
    public record Result(String code,Page page){}
    public record Page(UUID scopeId,OffsetDateTime asOf,String accountRef,String currency,boolean simulated,int offset,int limit,
                       long totalCount,String balanceMinor,String incomingMinor,String outgoingMinor,String netMinor,List<Movement> movements){}
    public record Movement(UUID journalId,String operationType,String amountMinor,OffsetDateTime recordedAt,UUID transferId,String counterpartRef,String contactLabel){}
    private record Row(String code,OffsetDateTime asOf,String accountRef,String balanceMinor,long totalCount,String incomingMinor,
                       String outgoingMinor,String netMinor,Movement movement){}
}
