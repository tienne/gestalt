package com.example.shop

import org.springframework.beans.factory.annotation.Autowired
import org.springframework.stereotype.Component

@Component
class EmailListener(private val mailer: Mailer) : OrderListener {
    override fun placed(id: Long) = mailer.send(id)
}

@Component
class AuditListener : OrderListener {
    @Autowired
    lateinit var orderRepository: OrderRepository

    override fun placed(id: Long) {}
}
