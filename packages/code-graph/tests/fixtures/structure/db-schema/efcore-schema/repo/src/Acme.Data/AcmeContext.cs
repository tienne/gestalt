using Microsoft.EntityFrameworkCore;

namespace Acme.Data;

public class AcmeContext : DbContext
{
    public DbSet<Customer> Customers => Set<Customer>();
    public DbSet<Order> Orders => Set<Order>();
}
