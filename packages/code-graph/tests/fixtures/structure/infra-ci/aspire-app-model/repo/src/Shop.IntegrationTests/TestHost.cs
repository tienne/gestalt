public static class TestHost
{
    public static void Build(string[] args)
    {
        var builder = DistributedApplication.CreateBuilder(args);
        builder.AddRedis("test-cache");
    }
}
