package types

type Group struct {
	ID         string
	Name       string
	InviteCode string
}

type Destination struct {
	Name            string
	Latitude        float64
	Longitude       float64
	SetByUserID     string
	UpdatedAtUnixMs int64
}
