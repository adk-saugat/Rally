package handler

import (
	"net/http"
	"time"

	"github.com/adk-saugat/rally/gateway/internal/clients"
	"github.com/adk-saugat/rally/gateway/internal/utils/bearer"
	"github.com/adk-saugat/rally/gateway/internal/utils/httperr"
	"github.com/gin-gonic/gin"
)

type GroupHandler struct {
	groups *clients.GroupClient
	// Invite codes are 6 digits, so joining is rate limited to make guessing impractical.
	joinLimiter *rateLimiter
}

func NewGroupHandler(groups *clients.GroupClient) *GroupHandler {
	// 10 attempts at once, then one more every 6 seconds, per login session.
	return &GroupHandler{groups: groups, joinLimiter: newRateLimiter(10, 6*time.Second)}
}

type createGroupRequest struct {
	Name        string                 `json:"name"`
	Destination *setDestinationRequest `json:"destination"`
}

type joinGroupRequest struct {
	InviteCode string `json:"invite_code"`
}

type setDestinationRequest struct {
	Name      string   `json:"name"`
	Latitude  *float64 `json:"latitude"`
	Longitude *float64 `json:"longitude"`
}

type destinationResponse struct {
	Name            string  `json:"name"`
	Latitude        float64 `json:"latitude"`
	Longitude       float64 `json:"longitude"`
	SetByUserID     string  `json:"set_by_user_id"`
	UpdatedAtUnixMs int64   `json:"updated_at_unix_ms"`
}

func destinationJSON(destination *clients.Destination) *destinationResponse {
	if destination == nil {
		return nil
	}
	return &destinationResponse{
		Name:            destination.Name,
		Latitude:        destination.Latitude,
		Longitude:       destination.Longitude,
		SetByUserID:     destination.SetByUserID,
		UpdatedAtUnixMs: destination.UpdatedAtUnixMs,
	}
}

type memberResponse struct {
	UserID    string `json:"user_id"`
	Email     string `json:"email"`
	FirstName string `json:"first_name"`
}

func (handler *GroupHandler) CreateGroup(ginContext *gin.Context) {
	ctx, ok := bearer.Context(ginContext)
	if !ok {
		return
	}

	var request createGroupRequest
	if err := ginContext.ShouldBindJSON(&request); err != nil || request.Destination == nil ||
		request.Destination.Latitude == nil || request.Destination.Longitude == nil {
		ginContext.JSON(http.StatusBadRequest, gin.H{"error": "a group needs a name and a destination"})
		return
	}

	groupID, inviteCode, err := handler.groups.CreateGroup(ctx, request.Name,
		request.Destination.Name, *request.Destination.Latitude, *request.Destination.Longitude)
	if err != nil {
		httperr.Write(ginContext, err)
		return
	}

	ginContext.JSON(http.StatusOK, gin.H{
		"group_id":    groupID,
		"invite_code": inviteCode,
	})
}

func (handler *GroupHandler) JoinGroup(ginContext *gin.Context) {
	ctx, ok := bearer.Context(ginContext)
	if !ok {
		return
	}

	token, _ := bearer.Token(ginContext)
	if !handler.joinLimiter.allow(token) {
		ginContext.JSON(http.StatusTooManyRequests, gin.H{"error": "Too many attempts. Wait a minute and try again."})
		return
	}

	var request joinGroupRequest
	if err := ginContext.ShouldBindJSON(&request); err != nil {
		ginContext.JSON(http.StatusBadRequest, gin.H{"error": "invalid input"})
		return
	}

	groupID, name, err := handler.groups.JoinGroup(ctx, request.InviteCode)
	if err != nil {
		httperr.Write(ginContext, err)
		return
	}

	ginContext.JSON(http.StatusOK, gin.H{
		"group_id": groupID,
		"name":     name,
	})
}

func (handler *GroupHandler) ListMembers(ginContext *gin.Context) {
	ctx, ok := bearer.Context(ginContext)
	if !ok {
		return
	}

	groupID := ginContext.Param("group_id")
	members, err := handler.groups.ListMembers(ctx, groupID)
	if err != nil {
		httperr.Write(ginContext, err)
		return
	}

	response := make([]memberResponse, 0, len(members))
	for _, member := range members {
		response = append(response, memberResponse{
			UserID:    member.UserID,
			Email:     member.Email,
			FirstName: member.FirstName,
		})
	}

	ginContext.JSON(http.StatusOK, gin.H{"members": response})
}

func (handler *GroupHandler) LeaveGroup(ginContext *gin.Context) {
	ctx, ok := bearer.Context(ginContext)
	if !ok {
		return
	}

	if err := handler.groups.LeaveGroup(ctx, ginContext.Param("group_id")); err != nil {
		httperr.Write(ginContext, err)
		return
	}

	ginContext.Status(http.StatusNoContent)
}

// GetDestination responds with {"destination": ..., "can_edit": bool}; destination is
// null only for groups created before destinations were required.
func (handler *GroupHandler) GetDestination(ginContext *gin.Context) {
	ctx, ok := bearer.Context(ginContext)
	if !ok {
		return
	}

	destination, canEdit, err := handler.groups.GetDestination(ctx, ginContext.Param("group_id"))
	if err != nil {
		httperr.Write(ginContext, err)
		return
	}

	ginContext.JSON(http.StatusOK, gin.H{"destination": destinationJSON(destination), "can_edit": canEdit})
}

func (handler *GroupHandler) SetDestination(ginContext *gin.Context) {
	ctx, ok := bearer.Context(ginContext)
	if !ok {
		return
	}

	var request setDestinationRequest
	if err := ginContext.ShouldBindJSON(&request); err != nil || request.Latitude == nil || request.Longitude == nil {
		ginContext.JSON(http.StatusBadRequest, gin.H{"error": "invalid input"})
		return
	}

	destination, err := handler.groups.SetDestination(ctx, ginContext.Param("group_id"),
		request.Name, *request.Latitude, *request.Longitude)
	if err != nil {
		httperr.Write(ginContext, err)
		return
	}

	ginContext.JSON(http.StatusOK, gin.H{"destination": destinationJSON(destination)})
}
