package examples;

import java.util.HashSet;
import java.util.Set;

public final class Store {

    private final Set<String> orders = new HashSet<>();
    private final Set<String> usedCodes = new HashSet<>();

    public String order(String code) {
        if (usedCodes.contains(code)) {
            return "rejected";
        }
        usedCodes.add(code);
        orders.add(code);
        return "accepted";
    }

    public void cancel(String code) {
        orders.remove(code);
    }
}
