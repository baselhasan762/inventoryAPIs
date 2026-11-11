package com.inventoryAPIs.demo.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.UUID;
/**
 * Gives every request an ID, puts it in the logging context (MDC) so each log line carries it,
 * and returns it in the X-Request-Id header so a client can quote it when reporting a problem.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestIdFilter extends OncePerRequestFilter {

    private static final String HEADER ="X-Request-Id";
    private static final String MDC_KEY ="requestId";

    @Override
    protected void doFilterInternal(HttpServletRequest
                                    request, HttpServletResponse response, FilterChain filterChain) throws ServletException , IOException {
    String requestId =
            UUID.randomUUID().toString();
    MDC.put(MDC_KEY,requestId);
    response.setHeader(HEADER,requestId);
    try{
        filterChain.doFilter(request,response);
    }
    finally{
        MDC.remove(MDC_KEY);
    }

    }
}
