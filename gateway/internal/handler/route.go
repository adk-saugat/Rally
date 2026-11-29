package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/adk-saugat/rally/gateway/internal/utils/bearer"
	"github.com/adk-saugat/rally/shared/utils"
	"github.com/gin-gonic/gin"
)

const routesEndpoint = "https://routes.googleapis.com/directions/v2:computeRoutes"

// Only these fields are requested. Asking for traffic, tolls, or steps would move each
// request to a pricier Routes SKU with a smaller free monthly allowance.
const routesFieldMask = "routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline"

// RouteHandler proxies Google Routes API so the API key never ships inside the app.
type RouteHandler struct {
	jwtSecret string
	apiKey    string
	client    *http.Client
	limiter   *rateLimiter
}

func NewRouteHandler(apiKey, jwtSecret string) *RouteHandler {
	return &RouteHandler{
		jwtSecret: jwtSecret,
		apiKey:    strings.TrimSpace(apiKey),
		client:    &http.Client{Timeout: 10 * time.Second},
		// Each user may burst 20 requests, then gets one more every 3 seconds.
		limiter: newRateLimiter(20, 3*time.Second),
	}
}

type routePoint struct {
	Latitude  *float64 `json:"latitude"`
	Longitude *float64 `json:"longitude"`
}

func (point routePoint) valid() bool {
	return point.Latitude != nil && point.Longitude != nil &&
		!math.IsNaN(*point.Latitude) && !math.IsNaN(*point.Longitude) &&
		*point.Latitude >= -90 && *point.Latitude <= 90 &&
		*point.Longitude >= -180 && *point.Longitude <= 180
}

func (point routePoint) waypoint() gin.H {
	return gin.H{"location": gin.H{"latLng": gin.H{
		"latitude": *point.Latitude, "longitude": *point.Longitude,
	}}}
}

type routeRequest struct {
	Origin      routePoint `json:"origin"`
	Destination routePoint `json:"destination"`
	// DRIVE (default), WALK, or BICYCLE.
	Mode string `json:"mode"`
}

type googleRoutesResponse struct {
	Routes []struct {
		DistanceMeters int    `json:"distanceMeters"`
		Duration       string `json:"duration"`
		Polyline       struct {
			EncodedPolyline string `json:"encodedPolyline"`
		} `json:"polyline"`
	} `json:"routes"`
}

// ComputeRoute responds with {"route": {...}} or {"route": null} when no route exists.
func (handler *RouteHandler) ComputeRoute(ginContext *gin.Context) {
	ctx, ok := bearer.AuthenticatedContext(ginContext, handler.jwtSecret)
	if !ok {
		return
	}
	if handler.apiKey == "" {
		ginContext.JSON(http.StatusServiceUnavailable, gin.H{"error": "routing is not configured"})
		return
	}
	if !handler.limiter.allow(utils.UserIDFromContext(ctx)) {
		ginContext.JSON(http.StatusTooManyRequests, gin.H{"error": "too many route requests"})
		return
	}

	var request routeRequest
	if err := ginContext.ShouldBindJSON(&request); err != nil || !request.Origin.valid() || !request.Destination.valid() {
		ginContext.JSON(http.StatusBadRequest, gin.H{"error": "invalid input"})
		return
	}
	mode := strings.ToUpper(strings.TrimSpace(request.Mode))
	if mode == "" {
		mode = "DRIVE"
	}
	if mode != "DRIVE" && mode != "WALK" && mode != "BICYCLE" {
		ginContext.JSON(http.StatusBadRequest, gin.H{"error": "invalid input"})
		return
	}

	body := gin.H{
		"origin":          request.Origin.waypoint(),
		"destination":     request.Destination.waypoint(),
		"travelMode":      mode,
		"polylineQuality": "OVERVIEW",
	}
	if mode == "DRIVE" {
		// Traffic-aware routing is billed at a higher tier.
		body["routingPreference"] = "TRAFFIC_UNAWARE"
	}

	route, status := handler.callGoogle(ctx, body)
	if status != http.StatusOK {
		ginContext.JSON(status, gin.H{"error": "could not compute route"})
		return
	}
	ginContext.JSON(http.StatusOK, gin.H{"route": route})
}

func (handler *RouteHandler) callGoogle(ctx context.Context, body gin.H) (gin.H, int) {
	payload, _ := json.Marshal(body)
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, routesEndpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, http.StatusInternalServerError
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Goog-Api-Key", handler.apiKey)
	request.Header.Set("X-Goog-FieldMask", routesFieldMask)

	response, err := handler.client.Do(request)
	if err != nil {
		log.Printf("routes: request failed: %v", err)
		return nil, http.StatusBadGateway
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusOK {
		var detail bytes.Buffer
		_, _ = detail.ReadFrom(io.LimitReader(response.Body, 4096))
		log.Printf("routes: google responded %d: %s", response.StatusCode, detail.String())
		return nil, http.StatusBadGateway
	}

	var decoded googleRoutesResponse
	if err := json.NewDecoder(response.Body).Decode(&decoded); err != nil {
		return nil, http.StatusBadGateway
	}
	if len(decoded.Routes) == 0 {
		return nil, http.StatusOK
	}
	route := decoded.Routes[0]
	seconds, _ := strconv.ParseFloat(strings.TrimSuffix(route.Duration, "s"), 64)
	return gin.H{
		"distance_meters":  route.DistanceMeters,
		"duration_seconds": int(math.Round(seconds)),
		"polyline":         route.Polyline.EncodedPolyline,
	}, http.StatusOK
}

// rateLimiter is a per-key token bucket (used per user for routes, per session for joins).
type rateLimiter struct {
	mu       sync.Mutex
	capacity float64
	refill   time.Duration
	buckets  map[string]*rateBucket
}

type rateBucket struct {
	tokens float64
	last   time.Time
}

func newRateLimiter(capacity int, refill time.Duration) *rateLimiter {
	return &rateLimiter{capacity: float64(capacity), refill: refill, buckets: map[string]*rateBucket{}}
}

func (limiter *rateLimiter) allow(userID string) bool {
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	now := time.Now()
	bucket, ok := limiter.buckets[userID]
	if !ok {
		bucket = &rateBucket{tokens: limiter.capacity, last: now}
		limiter.buckets[userID] = bucket
	}
	bucket.tokens = math.Min(limiter.capacity, bucket.tokens+now.Sub(bucket.last).Seconds()/limiter.refill.Seconds())
	bucket.last = now
	if bucket.tokens < 1 {
		return false
	}
	bucket.tokens--
	return true
}
