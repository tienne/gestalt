package com.example.shop;

import java.time.Clock;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class OrderService {
  private static final int LIMIT = 10;
  private final OrderRepository orderRepository;
  private final PaymentGateway paymentGateway;
  private final Clock systemClock;
  private final List<OrderListener> listeners;
  private int counter = 0;

  public int place() {
    final int local = LIMIT;
    return local + counter;
  }
}
