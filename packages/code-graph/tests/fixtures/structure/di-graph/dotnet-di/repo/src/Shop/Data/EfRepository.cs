namespace Shop.Data;

public interface IRepository<T> { }

public class EfRepository<T> : IRepository<T> where T : class
{
    public EfRepository() { }

    public EfRepository(ShopDb db) { }
}

public class ShopDb : DbContext { }
public record Order(int Id);
