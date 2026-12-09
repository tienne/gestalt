namespace Acme.Core.Models
{
    public record Order(int Id, decimal Total);

    public enum OrderState
    {
        Draft,
        [Description("확정")] Confirmed = 2,
        Cancelled
    }

    public delegate void OrderHandler(Order order);

    public partial struct Money
    {
        public decimal Amount;
        public static Money operator +(Money a, Money b) => new Money { Amount = a.Amount + b.Amount };
    }
}
