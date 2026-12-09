namespace Shop.Services;

public interface IOrderService { }

public class OrderService(
    IRepository<Order> orders,
    IClock clock,
    [FromKeyedServices("email")] INotifier notifier,
    IEnumerable<INotifier> all,
    ILogger<OrderService> logger) : IOrderService
{
}

public interface INotifier { }
public class EmailNotifier : INotifier { }
public class SmsNotifier : INotifier
{
    public SmsNotifier(IClock clock) { }
}

public interface IClock { }
public sealed class SystemClock : IClock { }
public sealed class FixedClock : IClock { }
