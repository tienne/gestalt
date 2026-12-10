var builder = DistributedApplication.CreateBuilder(args);

var password = builder.AddParameter("pg-password", secret: true);
var postgres = builder.AddPostgres("postgres", password: password)
    .WithDataVolume();
var catalogDb = postgres.AddDatabase("catalogdb");
var cache = builder.AddRedis("cache");
// var ghost = builder.AddRedis("ghost");

var migrations = builder.AddProject<Projects.Shop_Migrations>("migrations")
    .WithReference(catalogDb)
    .WaitFor(catalogDb);

var api = builder.AddProject<Projects.Shop_Api>("api")
    .WithReference(catalogDb)
    .WithReference(cache)
    .WaitForCompletion(migrations)
    .WithReplicas(2);

builder.AddContainer("mailpit", "axllent/mailpit", "v1.20");

builder.AddNpmApp("web", "../Shop.Web")
    .WithReference(api.GetEndpoint("http"))
    .WithExternalHttpEndpoints();

builder.Build().Run();
