package com.example.shop;

import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class OrderController {
  private final OrderService orderService;
  private final PaymentGateway gateway;

  public OrderController(OrderService orderService, @Qualifier("adyen") PaymentGateway gateway) {
    this.orderService = orderService;
    this.gateway = gateway;
  }
}
