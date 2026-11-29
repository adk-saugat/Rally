package clients

import (
	"context"

	"github.com/adk-saugat/rally/gateway/internal/utils/grpcmeta"
	groupv1 "github.com/adk-saugat/rally/gen/group/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

type Member struct {
	UserID    string
	Email     string
	FirstName string
}

type Destination struct {
	Name            string
	Latitude        float64
	Longitude       float64
	SetByUserID     string
	UpdatedAtUnixMs int64
}

type GroupClient struct {
	connection *grpc.ClientConn
	groups     groupv1.GroupServiceClient
}

func NewGroupClient(address string) (*GroupClient, error) {
	connection, err := grpc.NewClient(address, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return nil, err
	}

	return &GroupClient{
		connection: connection,
		groups:     groupv1.NewGroupServiceClient(connection),
	}, nil
}

func (client *GroupClient) CreateGroup(ctx context.Context, name, destinationName string, latitude, longitude float64) (groupID, inviteCode string, err error) {
	response, err := client.groups.CreateGroup(grpcmeta.OutgoingWithAuthorization(ctx), &groupv1.CreateGroupRequest{
		Name: name,
		Destination: &groupv1.PlaceInput{
			Name:      destinationName,
			Latitude:  latitude,
			Longitude: longitude,
		},
	})
	if err != nil {
		return "", "", err
	}
	return response.GetGroupId(), response.GetInviteCode(), nil
}

func (client *GroupClient) JoinGroup(ctx context.Context, inviteCode string) (groupID, name string, err error) {
	response, err := client.groups.JoinGroup(grpcmeta.OutgoingWithAuthorization(ctx), &groupv1.JoinGroupRequest{
		InviteCode: inviteCode,
	})
	if err != nil {
		return "", "", err
	}
	return response.GetGroupId(), response.GetName(), nil
}

func (client *GroupClient) ListMembers(ctx context.Context, groupID string) ([]Member, error) {
	response, err := client.groups.ListMembers(grpcmeta.OutgoingWithAuthorization(ctx), &groupv1.ListMembersRequest{
		GroupId: groupID,
	})
	if err != nil {
		return nil, err
	}

	members := make([]Member, 0, len(response.GetMembers()))
	for _, member := range response.GetMembers() {
		members = append(members, Member{
			UserID:    member.GetUserId(),
			Email:     member.GetEmail(),
			FirstName: member.GetFirstName(),
		})
	}
	return members, nil
}

func (client *GroupClient) LeaveGroup(ctx context.Context, groupID string) error {
	_, err := client.groups.LeaveGroup(grpcmeta.OutgoingWithAuthorization(ctx), &groupv1.LeaveGroupRequest{
		GroupId: groupID,
	})
	return err
}

func (client *GroupClient) Close() error {
	return client.connection.Close()
}

// GetDestination also reports whether the caller may change it.
func (client *GroupClient) GetDestination(ctx context.Context, groupID string) (*Destination, bool, error) {
	response, err := client.groups.GetDestination(grpcmeta.OutgoingWithAuthorization(ctx), &groupv1.GetDestinationRequest{
		GroupId: groupID,
	})
	if err != nil {
		return nil, false, err
	}
	return destinationFromMessage(response.GetDestination()), response.GetCanEdit(), nil
}

func (client *GroupClient) SetDestination(ctx context.Context, groupID, name string, latitude, longitude float64) (*Destination, error) {
	response, err := client.groups.SetDestination(grpcmeta.OutgoingWithAuthorization(ctx), &groupv1.SetDestinationRequest{
		GroupId:   groupID,
		Name:      name,
		Latitude:  latitude,
		Longitude: longitude,
	})
	if err != nil {
		return nil, err
	}
	return destinationFromMessage(response.GetDestination()), nil
}

func destinationFromMessage(message *groupv1.Destination) *Destination {
	if message == nil {
		return nil
	}
	return &Destination{
		Name:            message.GetName(),
		Latitude:        message.GetLatitude(),
		Longitude:       message.GetLongitude(),
		SetByUserID:     message.GetSetByUserId(),
		UpdatedAtUnixMs: message.GetUpdatedAtUnixMs(),
	}
}
