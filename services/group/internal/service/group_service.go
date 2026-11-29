package service

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"math"
	"math/big"
	"strings"

	"github.com/adk-saugat/rally/services/group/internal/repository"
	"github.com/adk-saugat/rally/shared/types"
)

type UserDirectory interface {
	GetUsers(ctx context.Context, userIDs []string) ([]*types.User, error)
}

type GroupService interface {
	CreateGroup(ctx context.Context, name, userID string, destination types.Destination) (*types.Group, *types.Destination, error)
	JoinGroup(ctx context.Context, inviteCode, userID string) (*types.Group, error)
	ListMembers(ctx context.Context, groupID, userID string) ([]*types.User, error)
	IsMember(ctx context.Context, groupID, userID string) (bool, error)
	LeaveGroup(ctx context.Context, groupID, userID string) error
	// GetDestination also reports whether userID may change it.
	GetDestination(ctx context.Context, groupID, userID string) (*types.Destination, bool, error)
	SetDestination(ctx context.Context, groupID, userID string, destination types.Destination) (*types.Destination, error)
}

type groupService struct {
	repo  repository.GroupRepository
	users UserDirectory
}

func NewGroupService(repo repository.GroupRepository, users UserDirectory) GroupService {
	return &groupService{repo: repo, users: users}
}

func (service *groupService) CreateGroup(ctx context.Context, name, userID string, destination types.Destination) (*types.Group, *types.Destination, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil, nil, types.ErrUnauthorized
	}

	name = strings.TrimSpace(name)
	if name == "" {
		return nil, nil, types.ErrInvalidInput
	}
	if err := normalizeDestination(&destination); err != nil {
		return nil, nil, err
	}

	// 6-digit codes can collide; try a few fresh ones before giving up.
	for attempt := 0; attempt < 5; attempt++ {
		inviteCode, err := generateInviteCode()
		if err != nil {
			return nil, nil, err
		}
		group := &types.Group{Name: name, InviteCode: inviteCode}
		err = service.repo.CreateGroup(ctx, group, userID, &destination)
		if errors.Is(err, types.ErrInviteCodeTaken) {
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		return group, &destination, nil
	}
	return nil, nil, errors.New("could not allocate an invite code")
}

func (service *groupService) JoinGroup(ctx context.Context, inviteCode, userID string) (*types.Group, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil, types.ErrUnauthorized
	}

	inviteCode = normalizeInviteCode(inviteCode)
	if inviteCode == "" {
		return nil, types.ErrInvalidInput
	}

	group, err := service.repo.GetGroupByInviteCode(ctx, inviteCode)
	if err != nil {
		return nil, err
	}

	if err := service.repo.JoinGroup(ctx, group.ID, userID); err != nil {
		return nil, err
	}

	return group, nil
}

func (service *groupService) ListMembers(ctx context.Context, groupID, userID string) ([]*types.User, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil, types.ErrUnauthorized
	}

	groupID = strings.TrimSpace(groupID)
	if groupID == "" {
		return nil, types.ErrInvalidInput
	}

	members, err := service.repo.ListMembers(ctx, groupID)
	if err != nil {
		return nil, err
	}

	isMember := false
	userIDs := make([]string, 0, len(members))
	for _, member := range members {
		userIDs = append(userIDs, member.ID)
		if member.ID == userID {
			isMember = true
		}
	}
	if !isMember {
		return nil, types.ErrPermissionDenied
	}

	profiles, err := service.users.GetUsers(ctx, userIDs)
	if err != nil {
		return nil, err
	}

	profilesByID := make(map[string]*types.User, len(profiles))
	for _, profile := range profiles {
		profilesByID[profile.ID] = profile
	}

	for _, member := range members {
		profile, ok := profilesByID[member.ID]
		if !ok {
			continue
		}
		member.Email = profile.Email
		member.FirstName = profile.FirstName
	}

	return members, nil
}

func (service *groupService) IsMember(ctx context.Context, groupID, userID string) (bool, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return false, types.ErrUnauthorized
	}

	groupID = strings.TrimSpace(groupID)
	if groupID == "" {
		return false, types.ErrInvalidInput
	}

	return service.repo.IsMember(ctx, groupID, userID)
}

func (service *groupService) LeaveGroup(ctx context.Context, groupID, userID string) error {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return types.ErrUnauthorized
	}

	groupID = strings.TrimSpace(groupID)
	if groupID == "" {
		return types.ErrInvalidInput
	}

	return service.repo.LeaveGroup(ctx, groupID, userID)
}

// requireMember checks the IDs and that the caller belongs to the group.
func (service *groupService) requireMember(ctx context.Context, groupID, userID string) (string, string, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return "", "", types.ErrUnauthorized
	}
	groupID = strings.TrimSpace(groupID)
	if groupID == "" {
		return "", "", types.ErrInvalidInput
	}
	isMember, err := service.repo.IsMember(ctx, groupID, userID)
	if err != nil {
		return "", "", err
	}
	if !isMember {
		return "", "", types.ErrPermissionDenied
	}
	return groupID, userID, nil
}

func (service *groupService) GetDestination(ctx context.Context, groupID, userID string) (*types.Destination, bool, error) {
	groupID, userID, err := service.requireMember(ctx, groupID, userID)
	if err != nil {
		return nil, false, err
	}
	creator, err := service.repo.Creator(ctx, groupID)
	if err != nil {
		return nil, false, err
	}
	destination, err := service.repo.GetDestination(ctx, groupID)
	if err != nil {
		return nil, false, err
	}
	return destination, creator == "" || creator == userID, nil
}

func (service *groupService) SetDestination(ctx context.Context, groupID, userID string, destination types.Destination) (*types.Destination, error) {
	groupID, userID, err := service.requireMember(ctx, groupID, userID)
	if err != nil {
		return nil, err
	}

	if err := normalizeDestination(&destination); err != nil {
		return nil, err
	}

	// Only the creator may change it. Older groups have no recorded creator; the first
	// member to set a destination claims the group.
	creator, err := service.repo.Creator(ctx, groupID)
	if err != nil {
		return nil, err
	}
	if creator == "" {
		if err := service.repo.ClaimCreator(ctx, groupID, userID); err != nil {
			return nil, err
		}
		if creator, err = service.repo.Creator(ctx, groupID); err != nil {
			return nil, err
		}
	}
	if creator != userID {
		return nil, types.ErrPermissionDenied
	}
	destination.SetByUserID = userID

	if err := service.repo.SetDestination(ctx, groupID, &destination); err != nil {
		return nil, err
	}
	return &destination, nil
}

func normalizeDestination(destination *types.Destination) error {
	destination.Name = strings.TrimSpace(destination.Name)
	if destination.Name == "" {
		destination.Name = "Destination"
	}
	if len(destination.Name) > 200 ||
		math.IsNaN(destination.Latitude) || math.IsNaN(destination.Longitude) ||
		destination.Latitude < -90 || destination.Latitude > 90 ||
		destination.Longitude < -180 || destination.Longitude > 180 {
		return types.ErrInvalidInput
	}
	return nil
}

// generateInviteCode returns 6 random digits, stored without the dash the app shows.
func generateInviteCode() (string, error) {
	number, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", number.Int64()), nil
}

// normalizeInviteCode accepts "482-913", "482 913" or "482913". Older 8-character
// codes still work too.
func normalizeInviteCode(code string) string {
	return strings.ToLower(strings.NewReplacer("-", "", " ", "").Replace(strings.TrimSpace(code)))
}
