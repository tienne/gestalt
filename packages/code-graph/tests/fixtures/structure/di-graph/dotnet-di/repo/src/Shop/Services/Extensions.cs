namespace Shop.Services;

public static class Extensions
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services)
    {
        services.AddSingleton<ICache, RedisCache>();
        return services;
    }
}
