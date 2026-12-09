package com.acme.shop

import com.acme.domain.Member
import jakarta.persistence.*

@Entity
@Table(name = "purchases")
class Purchase(
    @Id
    @GeneratedValue
    val id: Long = 0,

    @ManyToOne
    val member: Member,

    @Column(name = "memo")
    var note: String?,

    var quantity: Int,
)
