package server

import (
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"observability/bff/internal/audit"
)

type tokenBucket struct {
	tokens   float64
	lastSeen time.Time
}

// ipRateLimiter is a thread-safe per-IP token-bucket rate limiter.
type ipRateLimiter struct {
	mu      sync.Mutex
	rps     float64
	burst   float64
	buckets map[string]*tokenBucket
	now     func() time.Time
}

func newIPRateLimiter(rps float64, defaultBurst int) *ipRateLimiter {
	burst := float64(defaultBurst)
	if rps > 0 {
		burst = math.Ceil(rps * 2)
		if burst < 1 {
			burst = 1
		}
	}
	return &ipRateLimiter{
		rps:     rps,
		burst:   burst,
		buckets: make(map[string]*tokenBucket),
		now:     time.Now,
	}
}

func (l *ipRateLimiter) Allow(ip string) (bool, int) {
	if l == nil || l.rps <= 0 {
		return true, 0
	}
	if ip == "" {
		ip = "unknown"
	}

	now := l.now()
	l.mu.Lock()
	defer l.mu.Unlock()

	if len(l.buckets) > 1024 {
		cutoff := now.Add(-5 * time.Minute)
		for k, b := range l.buckets {
			if b.lastSeen.Before(cutoff) {
				delete(l.buckets, k)
			}
		}
	}

	b, ok := l.buckets[ip]
	if !ok {
		b = &tokenBucket{
			tokens:   l.burst,
			lastSeen: now,
		}
		l.buckets[ip] = b
	}

	elapsed := now.Sub(b.lastSeen).Seconds()
	if elapsed > 0 {
		b.tokens += elapsed * l.rps
		if b.tokens > l.burst {
			b.tokens = l.burst
		}
	}
	b.lastSeen = now

	if b.tokens >= 1.0 {
		b.tokens -= 1.0
		return true, 0
	}

	waitSec := int(math.Ceil((1.0 - b.tokens) / l.rps))
	if waitSec < 1 {
		waitSec = 1
	}
	return false, waitSec
}

func clientIPFromRequest(r *http.Request, trustedProxy *audit.TrustedProxyChecker) string {
	if trustedProxy != nil && trustedProxy.IsTrusted(r.RemoteAddr) {
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			if idx := strings.IndexByte(xff, ','); idx >= 0 {
				xff = strings.TrimSpace(xff[:idx])
			}
			if xff != "" {
				return xff
			}
		}
		if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
			return xri
		}
	}
	return audit.ExtractRemoteIP(r.RemoteAddr)
}
