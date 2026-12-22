package eu.wjbank.core.ledger;

import java.math.BigDecimal;
import java.math.RoundingMode;

/** EUR amounts represented as exact, signed integer cents. */
public record EuroAmount(long minorUnits) {
    public static EuroAmount parse(String euros) {
        return new EuroAmount(new BigDecimal(euros)
                .setScale(2, RoundingMode.UNNECESSARY)
                .movePointRight(2).longValueExact());
    }

    public EuroAmount plus(EuroAmount other) {
        return new EuroAmount(Math.addExact(minorUnits, other.minorUnits));
    }

    public BigDecimal toDecimal() {
        return BigDecimal.valueOf(minorUnits, 2);
    }
}
