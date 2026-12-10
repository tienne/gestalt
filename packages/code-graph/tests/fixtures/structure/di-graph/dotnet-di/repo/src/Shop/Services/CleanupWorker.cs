namespace Shop.Services;

public sealed class CleanupWorker : BackgroundService
{
    public CleanupWorker(IServiceScopeFactory scopes, IClock clock, ICache? cache = null) { }
}

public interface ICache { }
public class MemoryCache : ICache { }
public class RedisCache : ICache { }
