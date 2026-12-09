package com.acme.domain;

import jakarta.persistence.*;
import java.util.List;

@Entity
@Table(name = "members", indexes = {@Index(name = "idx_member_email", columnList = "email", unique = true)})
public class Member extends BaseEntity {
    @Column(nullable = false, length = 120)
    private String email;

    private String nickname;

    private int age;

    @Transient
    private String cached;

    private static final long serialVersionUID = 1L;

    @OneToMany(mappedBy = "member")
    private List<Purchase> purchases;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "team_id")
    private Team team;

    public String getEmail() {
        return email;
    }
}
