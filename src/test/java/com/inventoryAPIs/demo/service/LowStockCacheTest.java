package com.inventoryAPIs.demo.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.inventoryAPIs.demo.IntegrationTest;
import com.inventoryAPIs.demo.dto.LowStockProductDTO;
import com.inventoryAPIs.demo.dto.StockMovementRequestDTO;
import com.inventoryAPIs.demo.entity.Location;
import com.inventoryAPIs.demo.entity.MovementType;
import com.inventoryAPIs.demo.entity.Product;
import com.inventoryAPIs.demo.repository.LocationRepository;
import com.inventoryAPIs.demo.repository.ProductRepository;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

/** The low-stock report is cached in Redis; a stock movement must evict it so the next read is fresh. */
class LowStockCacheTest extends IntegrationTest {

    @Autowired
    private ProductService productService;

    @Autowired
    private StockMovementService stockMovementService;

    @Autowired
    private ProductRepository productRepository;

    @Autowired
    private LocationRepository locationRepository;

    @Value("${app.admin.email}")
    private String adminEmail;

    private Product product;
    private Location location;

    @BeforeEach
    void setUp() {
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(adminEmail, null, List.of())
        );

        product = productRepository.save(Product.builder()
                .sku(uniqueCode())
                .name("Low stock product")
                .unitPrice(BigDecimal.TEN)
                .costPrice(BigDecimal.ONE)
                .unitOfMeasure("pcs")
                .reorderLevel(5)
                .build());
        location = locationRepository.save(Location.builder().code(uniqueCode()).name("Cache Location").build());
    }

    @AfterEach
    void logOut() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void stockMovementRefreshesCachedReport() {
        assertThat(lowStockIds()).contains(product.getId());

        stockMovementService.create(new StockMovementRequestDTO(
                product.getId(), location.getId(), MovementType.IN, 10, "restock"
        ));

        assertThat(lowStockIds()).doesNotContain(product.getId());
    }

    private List<Long> lowStockIds() {
        return productService.findLowStock().stream()
                .map(LowStockProductDTO::getId)
                .toList();
    }

    private String uniqueCode() {
        return UUID.randomUUID().toString().substring(0, 8);
    }
}
