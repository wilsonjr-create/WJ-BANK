package eu.wjbank.core.transfers;

import java.util.UUID;
import java.util.regex.Pattern;

final class TransferPolicy {
    private static final Pattern REF = Pattern.compile("WJ-SIM-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}");
    private static final Pattern KEY = Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private static final Pattern MINOR = Pattern.compile("[1-9][0-9]{0,8}");
    private static final long MAX = 100_000_000L;

    private TransferPolicy() {}

    static Input validate(String ref, String amount, String key) {
        if (ref == null || !REF.matcher(ref).matches() || amount == null || !MINOR.matcher(amount).matches()
                || key == null || !KEY.matcher(key).matches()) throw new IllegalArgumentException("INVALID_TRANSFER");
        long minor = Long.parseLong(amount);
        if (minor > MAX) throw new IllegalArgumentException("INVALID_TRANSFER");
        return new Input(ref, minor, UUID.fromString(key));
    }
    record Input(String recipientRef, long minor, UUID key) {}
}
