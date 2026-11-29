package handler

import (
	"context"

	groupv1 "github.com/adk-saugat/rally/gen/group/v1"
	"github.com/adk-saugat/rally/services/group/internal/service"
	"github.com/adk-saugat/rally/shared/types"
	"github.com/adk-saugat/rally/shared/utils"
)

type GroupHandler struct {
	groupv1.UnimplementedGroupServiceServer
	groups service.GroupService
}

func NewGroupHandler(groups service.GroupService) *GroupHandler {
	return &GroupHandler{groups: groups}
}

func (handler *GroupHandler) CreateGroup(ctx context.Context, request *groupv1.CreateGroupRequest) (*groupv1.CreateGroupResponse, error) {
	if request == nil {
		return nil, types.GRPCError(types.ErrInvalidInput)
	}

	userID, err := userIDFromContext(ctx)
	if err != nil {
		return nil, err
	}

	place := request.GetDestination()
	if place == nil {
		return nil, types.GRPCError(types.ErrInvalidInput)
	}
	group, _, err := handler.groups.CreateGroup(ctx, request.GetName(), userID, types.Destination{
		Name:      place.GetName(),
		Latitude:  place.GetLatitude(),
		Longitude: place.GetLongitude(),
	})
	if err != nil {
		return nil, types.GRPCError(err)
	}

	return &groupv1.CreateGroupResponse{
		GroupId:    group.ID,
		InviteCode: group.InviteCode,
	}, nil
}

func (handler *GroupHandler) JoinGroup(ctx context.Context, request *groupv1.JoinGroupRequest) (*groupv1.JoinGroupResponse, error) {
	if request == nil {
		return nil, types.GRPCError(types.ErrInvalidInput)
	}

	userID, err := userIDFromContext(ctx)
	if err != nil {
		return nil, err
	}

	group, err := handler.groups.JoinGroup(ctx, request.GetInviteCode(), userID)
	if err != nil {
		return nil, types.GRPCError(err)
	}

	return &groupv1.JoinGroupResponse{
		GroupId: group.ID,
		Name:    group.Name,
	}, nil
}

func (handler *GroupHandler) ListMembers(ctx context.Context, request *groupv1.ListMembersRequest) (*groupv1.ListMembersResponse, error) {
	if request == nil {
		return nil, types.GRPCError(types.ErrInvalidInput)
	}

	userID, err := userIDFromContext(ctx)
	if err != nil {
		return nil, err
	}

	members, err := handler.groups.ListMembers(ctx, request.GetGroupId(), userID)
	if err != nil {
		return nil, types.GRPCError(err)
	}

	responseMembers := make([]*groupv1.User, 0, len(members))
	for _, member := range members {
		responseMembers = append(responseMembers, &groupv1.User{
			UserId:    member.ID,
			Email:     member.Email,
			FirstName: member.FirstName,
		})
	}

	return &groupv1.ListMembersResponse{Members: responseMembers}, nil
}

func (handler *GroupHandler) IsMember(ctx context.Context, request *groupv1.IsMemberRequest) (*groupv1.IsMemberResponse, error) {
	if request == nil {
		return nil, types.GRPCError(types.ErrInvalidInput)
	}

	userID, err := userIDFromContext(ctx)
	if err != nil {
		return nil, err
	}

	isMember, err := handler.groups.IsMember(ctx, request.GetGroupId(), userID)
	if err != nil {
		return nil, types.GRPCError(err)
	}

	return &groupv1.IsMemberResponse{IsMember: isMember}, nil
}

func (handler *GroupHandler) LeaveGroup(ctx context.Context, request *groupv1.LeaveGroupRequest) (*groupv1.LeaveGroupResponse, error) {
	if request == nil {
		return nil, types.GRPCError(types.ErrInvalidInput)
	}

	userID, err := userIDFromContext(ctx)
	if err != nil {
		return nil, err
	}

	if err := handler.groups.LeaveGroup(ctx, request.GetGroupId(), userID); err != nil {
		return nil, types.GRPCError(err)
	}

	return &groupv1.LeaveGroupResponse{}, nil
}

func (handler *GroupHandler) GetDestination(ctx context.Context, request *groupv1.GetDestinationRequest) (*groupv1.GetDestinationResponse, error) {
	if request == nil {
		return nil, types.GRPCError(types.ErrInvalidInput)
	}

	userID, err := userIDFromContext(ctx)
	if err != nil {
		return nil, err
	}

	destination, canEdit, err := handler.groups.GetDestination(ctx, request.GetGroupId(), userID)
	if err != nil {
		return nil, types.GRPCError(err)
	}

	return &groupv1.GetDestinationResponse{Destination: destinationMessage(destination), CanEdit: canEdit}, nil
}

func (handler *GroupHandler) SetDestination(ctx context.Context, request *groupv1.SetDestinationRequest) (*groupv1.SetDestinationResponse, error) {
	if request == nil {
		return nil, types.GRPCError(types.ErrInvalidInput)
	}

	userID, err := userIDFromContext(ctx)
	if err != nil {
		return nil, err
	}

	destination, err := handler.groups.SetDestination(ctx, request.GetGroupId(), userID, types.Destination{
		Name:      request.GetName(),
		Latitude:  request.GetLatitude(),
		Longitude: request.GetLongitude(),
	})
	if err != nil {
		return nil, types.GRPCError(err)
	}

	return &groupv1.SetDestinationResponse{Destination: destinationMessage(destination)}, nil
}

func destinationMessage(destination *types.Destination) *groupv1.Destination {
	if destination == nil {
		return nil
	}
	return &groupv1.Destination{
		Name:            destination.Name,
		Latitude:        destination.Latitude,
		Longitude:       destination.Longitude,
		SetByUserId:     destination.SetByUserID,
		UpdatedAtUnixMs: destination.UpdatedAtUnixMs,
	}
}

func userIDFromContext(ctx context.Context) (string, error) {
	userID := utils.UserIDFromContext(ctx)
	if userID == "" {
		return "", types.GRPCError(types.ErrUnauthorized)
	}
	return userID, nil
}
