package com.inventoryAPIs.demo.config;

import org.springframework.boot.cache.autoconfigure.RedisCacheManagerBuilderCustomizer;
import org.springframework.cache.annotation.EnableCaching;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.cache.RedisCacheWriter;
import org.springframework.data.redis.connection.RedisConnectionFactory;

@Configuration
@EnableCaching
public class CacheConfig {

    /**
     * Immediate writes: Spring Data Redis 4 writes and evicts in the background by default, so a read right
     * after an eviction could still get the old entry.
     * Transaction aware: evictions wait for the COMMIT, so no one can cache data that is about to change.
     */
    @Bean
    RedisCacheManagerBuilderCustomizer transactionAwareCache(RedisConnectionFactory connectionFactory) {
        return builder -> builder
                .cacheWriter(RedisCacheWriter.create(connectionFactory, writer -> writer.immediateWrites()))
                .transactionAware();
    }
}
