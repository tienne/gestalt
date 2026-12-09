using System;
using System.Collections.Generic;

namespace Acme.Core.Services;

/// <summary>주문 서비스</summary>
public class OrderService : IOrderService
{
    private readonly List<string> _log = new() { "start" };
    public const int MaxItems = 50;
    public event EventHandler? Changed;

    public OrderService(string name) : base()
    {
        Name = name;
    }

    public string Name { get; private set; } = "";

    [Obsolete("use PlaceAsync")]
    public void Place(int id) { _log.Add($"place {id}"); }

    public void Place(int id, string note = "x") => _log.Add(note);

    public T Find<T>(string key) where T : class
    {
        if (key == "{") { return null!; }
        return default!;
    }

    protected virtual bool CanCancel(Order order) => order.Total >= 0;

    private void Audit() { }

    internal void Reset() { }

    public string this[int index] => _log[index];

    public class Options
    {
        public bool Strict { get; set; }
        private int hidden;
    }

    private class Cache
    {
        public void Clear() { }
    }
}

public interface IOrderService
{
    string Name { get; }
    void Place(int id);
}

internal class Hidden
{
    public void Visible() { }
}
