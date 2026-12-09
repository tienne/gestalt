package com.example.shop;

import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;

@Primary
@Component
public class StripeGateway implements PaymentGateway {
  public void pay(long amount) {}
}
