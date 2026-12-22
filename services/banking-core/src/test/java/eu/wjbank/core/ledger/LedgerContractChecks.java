package eu.wjbank.core.ledger;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Dependency-free domain checks; can run before Maven dependencies are available. */
public final class LedgerContractChecks {
    private static final UUID A = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID B = UUID.fromString("00000000-0000-0000-0000-000000000002");

    public static void main(String[] args) {
        run();
        System.out.println("PASS — 10 ledger domain contract checks");
    }

    public static void run() {
        check(EuroAmount.parse("10.23").minorUnits() == 1023, "exact cents");
        check(EuroAmount.parse("0.10").plus(EuroAmount.parse("0.20")).minorUnits() == 30, "exact addition");
        expect(ArithmeticException.class, () -> EuroAmount.parse("1.001"));
        expect(ArithmeticException.class, () -> new EuroAmount(Long.MAX_VALUE).plus(new EuroAmount(1)));
        expect(IllegalArgumentException.class, () -> posting(A, PostingSide.DEBIT, 0));
        expect(IllegalArgumentException.class, () -> posting(A, PostingSide.DEBIT, -1));

        ArrayList<Posting> original = new ArrayList<>(List.of(
                posting(A, PostingSide.DEBIT, 1250), posting(B, PostingSide.CREDIT, 1250)));
        JournalEntry entry = journal(original);
        original.clear();
        check(entry.postings().size() == 2, "balanced entry defensive copy");
        expect(UnsupportedOperationException.class, () -> entry.postings().clear());
        expect(IllegalArgumentException.class, () -> journal(List.of(
                posting(A, PostingSide.DEBIT, 1250), posting(B, PostingSide.CREDIT, 1200))));
        expect(IllegalArgumentException.class, () -> journal(List.of(
                posting(A, PostingSide.DEBIT, 1250), posting(A, PostingSide.CREDIT, 1250))));
    }

    private static Posting posting(UUID account, PostingSide side, long cents) {
        return new Posting(account, side, new EuroAmount(cents));
    }
    private static JournalEntry journal(List<Posting> postings) {
        return new JournalEntry(UUID.randomUUID(), Instant.EPOCH, postings);
    }
    private static void check(boolean ok, String name) {
        if (!ok) throw new AssertionError(name);
    }
    private static void expect(Class<? extends Throwable> type, Runnable operation) {
        try {
            operation.run();
        } catch (Throwable error) {
            if (type.isInstance(error)) return;
            throw new AssertionError("Expected " + type.getName(), error);
        }
        throw new AssertionError("Expected " + type.getName());
    }
}
