package examples;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

public final class Pharmacy {

    public record Order(String item, int quantity) {}

    private final Map<String, Integer> stock = new HashMap<>();
    private final Set<Order> refunded = new HashSet<>();

    public void addStock(String item, int count) {
        stock.merge(item, count, Integer::sum);
    }

    public int stockOf(String item) {
        return stock.getOrDefault(item, 0);
    }

    public Order placeOrder(String item, int quantity) {
        addStock(item, -quantity);
        return new Order(item, quantity);
    }

    public void returnOrder(Order order) {
        refunded.add(order);
    }

    public boolean isRefunded(Order order) {
        return refunded.contains(order);
    }
}
