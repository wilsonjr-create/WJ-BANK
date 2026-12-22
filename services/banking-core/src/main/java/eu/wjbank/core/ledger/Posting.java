package eu.wjbank.core.ledger;

import java.util.Objects;
import java.util.UUID;

public record Posting(UUID ledgerAccountId, PostingSide side, EuroAmount amount) {
    public Posting {
        Objects.requireNonNull(ledgerAccountId, "ledgerAccountId");
        Objects.requireNonNull(side, "side");
        Objects.requireNonNull(amount, "amount");
        if (amount.minorUnits() <= 0) {
            throw new IllegalArgumentException("Posting amount must be positive");
        }
    }
}
