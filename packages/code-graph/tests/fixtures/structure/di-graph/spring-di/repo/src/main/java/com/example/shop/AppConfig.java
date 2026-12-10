package com.example.shop;

import java.time.Clock;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Scope;
import org.springframework.web.client.RestTemplate;

@Configuration
public class AppConfig {
  @Bean
  public Clock systemClock() {
    return Clock.systemUTC();
  }

  @Bean("auditClock")
  @Scope("prototype")
  public Clock auditClock() {
    return Clock.systemDefaultZone();
  }

  @Bean
  public RestTemplate restTemplate(RestTemplateBuilder builder) {
    return builder.build();
  }
}
