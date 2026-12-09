using Microsoft.Extensions.DependencyInjection.Extensions;
using Shop.Data;
using Shop.Services;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
builder.Services.AddScoped<IOrderService, OrderService>();
builder.Services.AddSingleton<IClock, SystemClock>();
builder.Services.AddSingleton<IClock>(sp => new FixedClock());
builder.Services.AddKeyedTransient<INotifier, EmailNotifier>("email");
builder.Services.AddTransient<INotifier, EmailNotifier>();
builder.Services.AddTransient<INotifier, SmsNotifier>();
builder.Services.AddScoped(typeof(IRepository<>), typeof(EfRepository<>));
builder.Services.AddDbContext<ShopDb>(o => o.UseSqlite("Data Source=shop.db"));
builder.Services.AddHostedService<CleanupWorker>();
builder.Services.TryAddSingleton<ICache>(new MemoryCache());
builder.Services.AddInfrastructure();

var app = builder.Build();
app.Run();
