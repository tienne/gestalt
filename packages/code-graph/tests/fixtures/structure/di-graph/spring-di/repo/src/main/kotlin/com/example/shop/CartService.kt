package com.example.shop

import java.time.Clock
import org.springframework.stereotype.Service
import org.springframework.web.context.annotation.RequestScope

@Service
@RequestScope
class CartService(
    private val orderService: OrderService,
    private val clock: Clock?,
) {
    fun total(): Int = orderService.place()
}
