package com.example.shop;

import org.springframework.stereotype.Component;

@Component
public class FakeGateway implements PaymentGateway {
  public void pay(long amount) {}
}
