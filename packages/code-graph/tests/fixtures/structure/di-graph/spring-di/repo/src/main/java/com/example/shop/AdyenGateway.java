package com.example.shop;

import org.springframework.stereotype.Component;

@Component("adyen")
public class AdyenGateway implements PaymentGateway {
  public void pay(long amount) {}
}
