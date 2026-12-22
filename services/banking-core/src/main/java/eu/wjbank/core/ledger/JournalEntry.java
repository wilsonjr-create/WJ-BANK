package eu.wjbank.core.ledger;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/** An immutable, balanced EUR journal entry. Persistence and authorization are separate concerns. */
public record JournalEntry(UUID id, Instant recordedAt, List<Posting> postings) {
    public JournalEntry {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(recordedAt, "recordedAt");
        postings = List.copyOf(postings);
        if (postings.size() < 2) {
            throw new IllegalArgumentException("At least two postings required");
        }
        long debit = 0;
        long credit = 0;
        for (Posting posting : postings) {
            switch (posting.side()) {
                case DEBIT -> debit = Math.addExact(debit, posting.amount().minorUnits());
                case CREDIT -> credit = Math.addExact(credit, posting.amount().minorUnits());
            }
        }
        if (debit != credit) {
            throw new IllegalArgumentException("Journal entry must be balanced");
        }
        if (postings.stream().map(Posting::ledgerAccountId).distinct().count() < 2) {
            throw new IllegalArgumentException("At least two distinct ledger accounts required");
        }
    }
}
