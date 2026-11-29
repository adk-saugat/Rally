import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import type MapView from 'react-native-maps';
import type { LatLng } from 'react-native-maps';
import * as Location from 'expo-location';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import BottomSheet from '../components/BottomSheet';
import Button from '../components/Button';
import FormField from '../components/FormField';
import RallyMap, { cameraRegion, YOU_COLOR } from '../components/RallyMap';
import useDestination from '../hooks/useDestination';
import useRoutes, { type Traveler, type TravelerRoute } from '../hooks/useRoutes';
import { formatDistance, formatDuration } from '../utils/polyline';
import useDeviceLocation from '../hooks/useDeviceLocation';
import useGroups from '../hooks/useGroups';
import useLiveLocations from '../hooks/useLiveLocations';
import { useSession } from '../session/SessionProvider';
import { formatInviteCode, type Group } from '../services/groups';
import CodeInput from '../components/CodeInput';
import { initial, lastSeen, memberColor, STALE_AFTER_MS, STALE_COLOR } from '../utils/members';

type Panel =
  | 'groups'
  | 'create'
  | 'join'
  | 'profile'
  | 'members'
  | 'leave'
  | 'location'
  | 'destination'
  | null;
type Place = LatLng & { name: string };
// Members whose last position is older than this aren't routed (they've likely stopped).
const ROUTE_STALE_MS = 2 * 60 * 1000;

function routeSummary(route: TravelerRoute | undefined): string {
  if (!route) return 'Finding route…';
  if (route.arrived) return 'Arrived';
  if (route.coordinates.length < 2) return 'No route';
  return `${formatDuration(route.durationSeconds)} · ${formatDistance(route.distanceMeters)}`;
}

async function placeName(point: LatLng): Promise<string> {
  try {
    const [place] = await Location.reverseGeocodeAsync(point);
    if (!place) return '';
    const street = [place.streetNumber, place.street].filter(Boolean).join(' ');
    return place.name && place.name !== place.streetNumber
      ? place.name
      : street || place.city || '';
  } catch {
    return '';
  }
}
const INK = '#294E3B';
const DARK = '#233E33';
const MUTED = '#75806D';
const LEAF = '#86A760';
const PAPER = '#FDFCF8';
const DANGER = '#A1392A';
const shadow = (opacity: number, radius: number, y: number) => ({
  shadowColor: DARK,
  shadowOpacity: opacity,
  shadowRadius: radius,
  shadowOffset: { width: 0, height: y },
  elevation: Math.round(radius / 3),
});

const panelTitles = {
  groups: 'Your groups',
  create: 'Create a group',
  join: 'Join your people',
  profile: 'Your Rally',
  members: 'Your crew',
  leave: 'Leave group?',
  location: 'Turn on location',
  destination: 'Destination',
};

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const { session, signOut, locationPromptPending, consumeLocationPrompt } = useSession();
  const location = useDeviceLocation();
  const group = useGroups();
  const live = useLiveLocations(
    group.selected?.id,
    location.position,
    location.access === 'granted' && location.active && group.verified,
  );
  const map = useRef<MapView>(null);
  const centered = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [value, setValue] = useState('');
  const [now, setNow] = useState(Date.now());
  const [cardHeight, setCardHeight] = useState(240);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState<Group | null>(null);
  const onMapReady = useCallback(() => setMapReady(true), []);
  const destination = useDestination(
    group.verified ? group.selected?.id : undefined,
    location.active,
  );
  const [draft, setDraft] = useState<Place | null>(null);
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  // Create flow: the new group's name and destination.
  const [groupName, setGroupName] = useState('');
  const [createPlace, setCreatePlace] = useState<Place | null>(null);
  // While set, the sheet is hidden so a long-press on the map can choose the place.
  const [picking, setPicking] = useState<'create' | 'destination' | null>(null);
  const draftToken = useRef(0);

  useEffect(() => {
    if (!location.active) return;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [location.active]);

  useEffect(() => {
    if (mapReady && location.position && !centered.current) {
      map.current?.animateToRegion(cameraRegion(location.position), 700);
      centered.current = true;
    }
  }, [mapReady, location.position]);

  // Ask for location every time the user signs in (not on a restored session).
  useEffect(() => {
    if (!locationPromptPending || location.access === 'loading') return;
    consumeLocationPrompt();
    if (location.access === 'explain' || location.access === 'denied')
      void location.requestAccess();
    else if (location.access === 'blocked') open('location');
  }, [locationPromptPending, location.access, consumeLocationPrompt]);

  function open(next: Panel) {
    setError('');
    group.setMessage('');
    destination.setMessage('');
    setValue('');
    setDraft(null);
    setResults([]);
    setPicking(null);
    setPanel(next);
  }

  function startCreate() {
    setGroupName('');
    setCreatePlace(null);
    open('create');
  }

  // Fills in a chosen spot's name from the nearest address, unless the user typed one.
  function nameFromAddress(
    point: LatLng,
    update: (fill: (current: Place | null) => Place | null) => void,
  ) {
    const token = ++draftToken.current;
    void placeName(point).then((name) => {
      if (token !== draftToken.current || !name) return;
      update((current) => (current && !current.name ? { ...current, name } : current));
    });
  }

  function choose(place: Place) {
    setResults([]);
    setValue('');
    if (panel === 'create' || picking === 'create') setCreatePlace(place);
    else setDraft(place);
    if (!place.name)
      nameFromAddress(
        place,
        panel === 'create' || picking === 'create' ? setCreatePlace : setDraft,
      );
  }

  // Long-press on the map: chooses the place while picking; otherwise the creator can
  // long-press to propose a new destination.
  function onMapLongPress(point: LatLng) {
    const spot = { ...point, name: '' };
    if (picking === 'create') {
      choose(spot);
      setPicking(null);
      setPanel('create');
    } else if (picking === 'destination' || (group.selected && destination.canEdit && !panel)) {
      if (!picking) open('destination');
      choose(spot);
      setPicking(null);
      setPanel('destination');
    }
  }

  function pickOnMap(target: 'create' | 'destination') {
    setResults([]);
    setPanel(null);
    setPicking(target);
  }

  function cancelPicking() {
    const target = picking;
    setPicking(null);
    setPanel(target);
  }

  async function search() {
    const query = value.trim();
    if (!query || searching) return;
    setSearching(true);
    setResults([]);
    destination.setMessage('');
    try {
      const found = (await Location.geocodeAsync(query)).slice(0, 3);
      const places = await Promise.all(
        found.map(async (point) => ({
          latitude: point.latitude,
          longitude: point.longitude,
          name: (await placeName(point)) || query,
        })),
      );
      setResults(places);
      if (places.length === 0) destination.setMessage('No places found. Try a full address.');
    } catch {
      destination.setMessage('Search isn’t available right now. Long-press the map instead.');
    } finally {
      setSearching(false);
    }
  }

  async function confirmDestination() {
    if (!draft) return;
    const name = draft.name.trim() || 'Destination';
    if (await destination.set({ ...draft, name })) {
      setPanel(null);
      setDraft(null);
      fitTrip({ latitude: draft.latitude, longitude: draft.longitude });
    }
  }

  // Frame you, the destination, and your route.
  function fitTrip(target?: LatLng) {
    const goal = target ?? destination.destination;
    if (!goal) return;
    const coordinates: LatLng[] = [goal, ...(routes.routes.me?.coordinates ?? [])];
    if (location.position && locationOn) coordinates.push(location.position);
    if (coordinates.length === 1) {
      map.current?.animateToRegion(cameraRegion(goal), 500);
      return;
    }
    map.current?.fitToCoordinates(coordinates, {
      edgePadding: { top: 160, right: 60, bottom: cardHeight + 60, left: 60 },
      animated: true,
    });
  }
  function select(next: Group | null) {
    live.stop();
    live.retry();
    group.select(next);
    setPanel(null);
  }

  function askToLeave(target: Group) {
    open('leave');
    setLeaving(target);
  }

  async function confirmLeave() {
    if (!leaving) return;
    live.stop();
    if (await group.leave(leaving)) {
      setLeaving(null);
      setPanel(null);
    }
  }

  async function submit(code = value) {
    if (panel !== 'create' && panel !== 'join') return;
    if (panel === 'join' && code.length !== 6) return;
    live.stop();
    const ok =
      panel === 'create'
        ? !!createPlace &&
          (await group.submit('create', groupName, {
            ...createPlace,
            name: createPlace.name.trim() || 'Destination',
          }))
        : await group.submit('join', code);
    if (ok) setPanel(null);
  }

  async function logout() {
    if (loggingOut) return;
    live.stop();
    setLoggingOut(true);
    setError('');
    try {
      await signOut();
    } catch {
      setError('Could not remove the saved login. Please try logging out again.');
    } finally {
      setLoggingOut(false);
    }
  }

  async function shareInvite() {
    if (!group.selected?.inviteCode) return;
    try {
      await Share.share({
        message: `Join ${group.selected.name} on Rally. Invite code: ${formatInviteCode(
          group.selected.inviteCode,
        )}`,
      });
    } catch {
      setError('Could not open the share menu. Try again.');
    }
  }

  function recenter() {
    if (location.position && location.access === 'granted')
      map.current?.animateToRegion(cameraRegion(location.position), 500);
    else void location.requestAccess();
  }

  const locationOn = location.access === 'granted';
  const status = live.sharing
    ? live.status
    : live.status === 'Not sharing'
      ? 'Not sharing'
      : live.status;
  // Sheets show their own errors; only surface them over the map when no sheet is open.
  const notice = panel
    ? ''
    : error ||
      group.message ||
      location.message ||
      (location.access === 'denied'
        ? 'Location was declined. Tap the arrow button to allow it.'
        : '') ||
      (group.loadingMembers && group.selected ? 'Loading your crew…' : '');
  const noticeIsError = !panel && !!(error || group.message);
  // Everyone in the group except you; your own position is the blue dot.
  const crew = group.selected
    ? group.members.filter((member) => member.user_id !== session?.userID)
    : [];
  // The server replays recent positions on connect, which can include someone who has
  // since left. Once the member list is loaded, only show people still in the group.
  const points = Object.values(live.points).filter(
    (point) =>
      group.members.length === 0 ||
      group.members.some((member) => member.user_id === point.user_id),
  );

  // Who gets a route line: you, plus members with a recent position.
  const travelers: Traveler[] = [];
  if (destination.destination && locationOn && location.position)
    travelers.push({ id: 'me', ...location.position });
  if (destination.destination)
    for (const point of points)
      if (now - point.timestamp_unix_ms < ROUTE_STALE_MS)
        travelers.push({
          id: point.user_id,
          latitude: point.latitude,
          longitude: point.longitude,
        });
  const routes = useRoutes(destination.destination, travelers);
  const routeLines = Object.entries(routes.routes).map(([id, route]) => ({
    id,
    coordinates: route.coordinates,
    color: id === 'me' ? YOU_COLOR : memberColor(id),
  }));

  function focusMember(userID: string) {
    const point = live.points[userID];
    if (point) map.current?.animateToRegion(cameraRegion(point), 500);
  }

  // Search box + results + "pick on the map", shared by the create and destination sheets.
  // Called as a function (not a component) so it doesn't remount and lose keyboard focus.
  function placeSearch(target: 'create' | 'destination') {
    return (
      <>
        <FormField
          label={target === 'create' ? 'Destination' : 'Change to'}
          value={value}
          placeholder="Search an address or place"
          onChangeText={setValue}
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={search}
          maxLength={200}
        />
        <View style={styles.searchActions}>
          <View style={styles.grow}>
            <Button
              title="Search"
              secondary
              onPress={search}
              loading={searching}
              disabled={!value.trim()}
            />
          </View>
          <View style={styles.grow}>
            <Button title="Pick on map" secondary onPress={() => pickOnMap(target)} />
          </View>
        </View>
        {results.map((place) => (
          <Pressable
            key={`${place.latitude},${place.longitude}`}
            accessibilityRole="button"
            style={styles.groupRow}
            onPress={() => choose(place)}
          >
            <Ionicons name="location-outline" size={18} color={INK} />
            <Text style={styles.groupRowText} numberOfLines={2}>
              {place.name}
            </Text>
            <Text style={styles.chevron}>→</Text>
          </Pressable>
        ))}
      </>
    );
  }

  return (
    <View style={styles.screen}>
      <RallyMap
        ref={map}
        locationEnabled={location.access === 'granted' && location.active}
        position={location.access === 'granted' ? location.position : null}
        points={points}
        members={group.members}
        now={now}
        onReady={onMapReady}
        bottomPadding={cardHeight + Math.max(insets.bottom, 12) + 12}
        destination={destination.destination}
        routes={routeLines}
        onLongPress={onMapLongPress}
      />
      <View
        style={[
          styles.top,
          {
            top: insets.top + 12,
            left: Math.max(insets.left, 20),
            right: Math.max(insets.right, 20),
          },
        ]}
      >
        <View style={styles.header}>
          <Text style={styles.brand}>
            rally<Text style={styles.dot}>.</Text>
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open profile and settings"
            onPress={() => open('profile')}
            style={({ pressed }) => [styles.round, pressed && styles.pressed]}
          >
            <Ionicons name="person-circle-outline" size={26} color={INK} />
          </Pressable>
        </View>
        {picking ? (
          <View style={styles.pickBanner}>
            <Ionicons name="hand-left-outline" size={18} color={INK} />
            <Text style={styles.pickText}>Long-press the map to choose the destination.</Text>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={cancelPicking}>
              <Text style={styles.pickCancel}>Cancel</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      <View
        style={[
          styles.bottom,
          {
            bottom: Math.max(insets.bottom, 12),
            left: Math.max(insets.left, 16),
            right: Math.max(insets.right, 16),
          },
        ]}
        onLayout={(event) => setCardHeight(event.nativeEvent.layout.height)}
      >
        <View style={styles.mapActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              locationOn ? 'Center map on my location' : 'Turn on location access'
            }
            accessibilityState={{ busy: location.requesting }}
            disabled={location.access === 'loading' || location.requesting}
            onPress={recenter}
            style={({ pressed }) => [styles.round, pressed && styles.pressed]}
          >
            <Ionicons name={locationOn ? 'navigate' : 'navigate-outline'} size={22} color={INK} />
            {!locationOn && location.access !== 'loading' ? <View style={styles.offBadge} /> : null}
          </Pressable>
        </View>
        {notice ? (
          <View style={styles.notice}>
            <Ionicons
              name={noticeIsError ? 'alert-circle' : 'information-circle-outline'}
              size={18}
              color={noticeIsError ? DANGER : MUTED}
            />
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.noticeText, noticeIsError && styles.noticeError]}
            >
              {notice}
            </Text>
          </View>
        ) : null}
        <View style={styles.dock}>
          {group.selected || group.groups.length > 0 ? (
            <>
              <View style={styles.dockGroupRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Choose a group"
                  onPress={() => open('groups')}
                  style={({ pressed }) => [styles.groupPill, pressed && styles.pressed]}
                >
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>
                      {group.selected?.name.trim().charAt(0).toUpperCase() || '◎'}
                    </Text>
                    {live.sharing ? <View style={styles.liveBadge} /> : null}
                  </View>
                  <View style={styles.grow}>
                    <View style={styles.nameRow}>
                      <Text style={styles.groupName} numberOfLines={1}>
                        {group.selected?.name ?? 'Choose a group'}
                      </Text>
                      <Ionicons name="chevron-down" size={16} color={MUTED} />
                    </View>
                    <Text
                      style={[styles.statusText, live.sharing && styles.statusLive]}
                      numberOfLines={1}
                    >
                      {group.selected ? status : 'Tap to pick one of your groups'}
                    </Text>
                  </View>
                </Pressable>
                {group.selected ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      destination.canEdit ? 'Change destination' : 'View destination'
                    }
                    onPress={() => open('destination')}
                    style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
                  >
                    <Ionicons
                      name={destination.destination ? 'flag' : 'flag-outline'}
                      size={20}
                      color={destination.destination ? DANGER : INK}
                    />
                  </Pressable>
                ) : null}
                {group.selected ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="View group members"
                    onPress={() => open('members')}
                    style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
                  >
                    <Ionicons name="people-outline" size={20} color={INK} />
                  </Pressable>
                ) : null}
              </View>
              {group.selected && destination.destination ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Heading to ${destination.destination.name}. ${routeSummary(
                    routes.routes.me,
                  )}. Show route.`}
                  onPress={() => fitTrip()}
                  style={({ pressed }) => [styles.tripRow, pressed && styles.pressed]}
                >
                  <Ionicons name="flag" size={16} color={DANGER} />
                  <Text style={styles.tripName} numberOfLines={1}>
                    {destination.destination.name}
                  </Text>
                  <Text style={styles.tripEta} numberOfLines={1}>
                    {routes.message && !routes.routes.me
                      ? routes.message
                      : locationOn
                        ? routeSummary(routes.routes.me)
                        : 'Turn on location for a route'}
                  </Text>
                </Pressable>
              ) : null}
              {crew.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.crewRow}
                >
                  {crew.map((member) => {
                    const point = live.points[member.user_id];
                    const stale = !point || now - point.timestamp_unix_ms > STALE_AFTER_MS;
                    const route = routes.routes[member.user_id];
                    const state = point
                      ? lastSeen(point.timestamp_unix_ms, now) +
                        (route ? ` · ${routeSummary(route)}` : '')
                      : live.sharing
                        ? 'No location yet'
                        : live.paused
                          ? 'Not connected'
                          : 'Connecting…';
                    return (
                      <Pressable
                        key={member.user_id}
                        accessibilityRole="button"
                        accessibilityLabel={`${member.first_name}, ${state}`}
                        accessibilityState={{ disabled: !point }}
                        disabled={!point}
                        onPress={() => focusMember(member.user_id)}
                        style={({ pressed }) => [styles.crewChip, pressed && styles.pressed]}
                      >
                        <View
                          style={[
                            styles.crewDot,
                            {
                              backgroundColor:
                                point && !stale ? memberColor(member.user_id) : STALE_COLOR,
                            },
                          ]}
                        >
                          <Text style={styles.crewInitial}>{initial(member.first_name)}</Text>
                        </View>
                        <View>
                          <Text style={styles.crewName} numberOfLines={1}>
                            {member.first_name}
                          </Text>
                          <Text
                            style={[styles.crewState, point && !stale && styles.crewStateLive]}
                            numberOfLines={1}
                          >
                            {state}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}
              <View style={styles.divider} />
            </>
          ) : null}
          <View style={styles.nav}>
            <NavItem icon="people-circle-outline" label="Groups" onPress={() => open('groups')} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Create a group"
              onPress={() => startCreate()}
              style={({ pressed }) => [styles.navItem, pressed && styles.pressed]}
            >
              <View style={styles.centerButton}>
                <Ionicons name="add" size={28} color={PAPER} />
              </View>
              <Text style={[styles.navLabel, styles.navLabelStrong]}>Create</Text>
            </Pressable>
            <NavItem icon="enter-outline" label="Join" onPress={() => open('join')} />
          </View>
        </View>
      </View>
      <BottomSheet
        visible={panel !== null}
        title={panel ? panelTitles[panel] : ''}
        onClose={() => setPanel(null)}
        busy={group.busy || loggingOut}
      >
        {panel === 'join' && (
          <>
            <Text style={styles.copy}>Enter the 6-digit code someone in your group shared.</Text>
            <CodeInput
              label="Invite code"
              value={value}
              onChange={setValue}
              onComplete={(code) => void submit(code)}
              editable={!group.busy}
              autoFocus
            />
            <Button
              title="Join group"
              onPress={() => void submit()}
              loading={group.busy}
              disabled={!group.ready || value.length !== 6}
            />
          </>
        )}
        {panel === 'create' && (
          <>
            <Text style={styles.copy}>
              Name your adventure and choose where you’re heading. Only you can change the
              destination later.
            </Text>
            <FormField
              label="Group name"
              value={groupName}
              onChangeText={setGroupName}
              editable={!group.busy}
              returnKeyType="next"
              maxLength={100}
            />
            {createPlace ? (
              <>
                <FormField
                  label="Destination"
                  value={createPlace.name}
                  placeholder="Finding the address…"
                  onChangeText={(name) =>
                    setCreatePlace((current) => current && { ...current, name })
                  }
                  editable={!group.busy}
                  maxLength={100}
                />
                <Text style={styles.hint}>
                  {createPlace.latitude.toFixed(5)}, {createPlace.longitude.toFixed(5)}
                </Text>
                <Button
                  title="Choose a different place"
                  secondary
                  onPress={() => setCreatePlace(null)}
                  disabled={group.busy}
                />
              </>
            ) : (
              placeSearch('create')
            )}
            <Button
              title="Create group"
              onPress={() => void submit()}
              loading={group.busy}
              disabled={!group.ready || !groupName.trim() || !createPlace}
            />
          </>
        )}
        {panel === 'destination' && (
          <>
            {draft ? (
              <>
                <Text style={styles.copy}>
                  Everyone in {group.selected?.name ?? 'the group'} will see this spot and a route
                  to it.
                </Text>
                <FormField
                  label="Name"
                  value={draft.name}
                  placeholder="Finding the address…"
                  onChangeText={(name) => setDraft((current) => current && { ...current, name })}
                  editable={!destination.busy}
                  returnKeyType="done"
                  onSubmitEditing={confirmDestination}
                  maxLength={100}
                />
                <Text style={styles.hint}>
                  {draft.latitude.toFixed(5)}, {draft.longitude.toFixed(5)}
                </Text>
                <Button
                  title="Change destination"
                  onPress={confirmDestination}
                  loading={destination.busy}
                />
                <Button title="Back" secondary onPress={() => setDraft(null)} />
              </>
            ) : (
              <>
                {destination.destination ? (
                  <Text style={styles.copy}>
                    Heading to <Text style={styles.strong}>{destination.destination.name}</Text>.
                  </Text>
                ) : null}
                {destination.destination ? (
                  <Button
                    title="Show route"
                    secondary
                    onPress={() => {
                      setPanel(null);
                      fitTrip();
                    }}
                  />
                ) : null}
                {destination.canEdit ? (
                  placeSearch('destination')
                ) : (
                  <Text style={styles.hint}>
                    Only the person who created this group can change the destination.
                  </Text>
                )}
              </>
            )}
            {destination.message ? <Text style={styles.error}>{destination.message}</Text> : null}
          </>
        )}
        {panel === 'groups' && (
          <>
            <Text style={styles.copy}>
              Groups you’ve opened on this device. Opening a group shares your location with it
              while Rally is open.
            </Text>
            {!group.ready && <Text style={styles.hint}>Restoring your groups…</Text>}
            {group.ready && group.groups.length === 0 && (
              <Text style={styles.hint}>No groups yet. Start your next adventure below.</Text>
            )}
            {group.groups.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected: item.id === group.selected?.id }}
                style={styles.groupRow}
                onPress={() => select(item)}
              >
                <Text style={styles.groupRowText}>{item.name}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Leave ${item.name}`}
                  hitSlop={8}
                  onPress={() => askToLeave(item)}
                  style={styles.rowLeave}
                >
                  <Text style={styles.leaveText}>Leave</Text>
                </Pressable>
                <Text style={styles.chevron}>{item.id === group.selected?.id ? '✓' : '→'}</Text>
              </Pressable>
            ))}
            {group.selected && (
              <Button title="Use my personal map" secondary onPress={() => select(null)} />
            )}
            <Button title="Create group" onPress={() => startCreate()} />
            <Button title="Join with an invite" secondary onPress={() => open('join')} />
          </>
        )}
        {panel === 'members' && (
          <>
            <Text style={styles.copy}>{group.selected?.name}</Text>
            {group.selected?.inviteCode && (
              <View style={styles.invite}>
                <Text style={styles.eyebrow}>INVITE CODE</Text>
                <Text selectable style={styles.inviteCode}>
                  {formatInviteCode(group.selected.inviteCode)}
                </Text>
                <Button
                  title="Share invite"
                  secondary
                  onPress={() => {
                    void shareInvite();
                  }}
                />
              </View>
            )}
            {group.members.map((member) => {
              const point = live.points[member.user_id];
              const seconds = point
                ? Math.max(0, Math.floor((now - point.timestamp_unix_ms) / 1000))
                : null;
              return (
                <View key={member.user_id} style={styles.memberRow}>
                  <Text style={styles.groupRowText}>{member.first_name}</Text>
                  <Text style={styles.hint}>
                    {seconds === null
                      ? 'No shared position received'
                      : `Updated ${seconds}s ago${seconds > 30 ? ' · Last seen' : ''}`}
                  </Text>
                </View>
              );
            })}
            {!live.sharing && (
              <Text style={styles.hint}>
                {live.paused
                  ? 'Live updates stopped. Reopen the group to reconnect.'
                  : 'Live updates connect once your location is ready.'}{' '}
                Stopped members’ last positions may remain visible to peers until marked stale.
              </Text>
            )}
            <Button
              title="Refresh members"
              secondary
              onPress={group.refresh}
              loading={group.loadingMembers}
            />
            {group.selected && (
              <Button
                title="Leave group"
                danger
                onPress={() => group.selected && askToLeave(group.selected)}
              />
            )}
          </>
        )}
        {panel === 'leave' && leaving && (
          <>
            <Text style={styles.copy}>
              You’ll stop sharing with {leaving.name} and won’t see the crew on your map. You can
              rejoin later with the invite code. If you’re the last one in the group, it’s deleted.
            </Text>
            <Button
              title={`Leave ${leaving.name}`}
              danger
              onPress={() => {
                void confirmLeave();
              }}
              loading={group.busy}
            />
            <Button title="Stay" secondary onPress={() => setPanel(null)} />
          </>
        )}
        {panel === 'location' && (
          <>
            <Text style={styles.copy}>
              Rally needs your location to show you on the map. Location access is turned off for
              Rally, so turn it on in Settings. Once it’s on, Rally shares your location with the
              group you have open.
            </Text>
            <Button
              title="Open Settings"
              onPress={() => {
                setPanel(null);
                void location.requestAccess();
              }}
            />
            <Button title="Not now" secondary onPress={() => setPanel(null)} />
          </>
        )}
        {panel === 'profile' && (
          <>
            <Text style={styles.copy}>
              You’re signed in on this device. Your location is shared only with the group you have
              open, and only while Rally is open.
            </Text>
            <Text style={styles.hint}>
              Sharing pauses when Rally leaves the foreground and resumes when you return.
            </Text>
            <Button
              title={
                location.access === 'blocked' ? 'Open location settings' : 'Location permission'
              }
              secondary
              onPress={() => {
                void location.requestAccess();
              }}
              loading={location.requesting}
            />
            <Button
              title="Log out"
              onPress={() => {
                void logout();
              }}
              loading={loggingOut}
            />
          </>
        )}
        {(group.message || error) && (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error || group.message}
          </Text>
        )}
      </BottomSheet>
    </View>
  );
}

function NavItem({
  icon,
  label,
  onPress,
  accessibilityLabel,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => [styles.navItem, pressed && styles.pressed]}
    >
      <View style={styles.navIconBox}>
        <Ionicons name={icon} size={27} color={INK} />
      </View>
      <Text style={styles.navLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#E3EADA' },
  top: { position: 'absolute', gap: 14 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { fontSize: 40, fontWeight: '800', letterSpacing: -2, color: '#233E33' },
  dot: { color: '#86A760' },
  toolText: { color: '#294E3B', fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.7, transform: [{ scale: 0.97 }] },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: PAPER,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 11,
    ...shadow(0.08, 10, 2),
  },
  noticeText: { flex: 1, fontSize: 13, lineHeight: 18, color: MUTED },
  noticeError: { color: DANGER },
  dock: {
    backgroundColor: PAPER,
    borderRadius: 30,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E2E6DA',
    ...shadow(0.14, 22, 6),
  },
  dockGroupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 10,
  },
  groupPill: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  avatar: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: '#E8EEDB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 18, fontWeight: '800', color: INK },
  liveBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: LEAF,
    borderWidth: 2,
    borderColor: PAPER,
  },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  groupName: { flexShrink: 1, fontSize: 16, fontWeight: '700', letterSpacing: -0.3, color: DARK },
  statusText: { marginTop: 2, fontSize: 12, color: MUTED },
  statusLive: { color: '#5D8040', fontWeight: '600' },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F1F3EC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  crewRow: { gap: 8, paddingHorizontal: 12, paddingBottom: 10 },
  crewChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 5,
    paddingRight: 12,
    paddingVertical: 5,
    borderRadius: 22,
    backgroundColor: '#F1F3EC',
  },
  crewDot: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  crewInitial: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  crewName: { maxWidth: 110, fontSize: 13, fontWeight: '700', color: DARK },
  crewState: { fontSize: 11, color: MUTED },
  crewStateLive: { color: '#5D8040', fontWeight: '600' },
  strong: { fontWeight: '700', color: DARK },
  searchActions: { flexDirection: 'row', gap: 10 },
  pickBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: PAPER,
    ...shadow(0.15, 12, 4),
  },
  pickText: { flex: 1, fontSize: 14, fontWeight: '600', color: DARK },
  pickCancel: { fontSize: 14, fontWeight: '700', color: DANGER },
  tripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    marginBottom: 10,
    paddingHorizontal: 12,
    minHeight: 40,
    borderRadius: 14,
    backgroundColor: '#F6EFE9',
  },
  tripName: { flexShrink: 1, fontSize: 14, fontWeight: '700', color: DARK },
  tripEta: { marginLeft: 'auto', flexShrink: 1, fontSize: 13, fontWeight: '600', color: INK },
  divider: { height: StyleSheet.hairlineWidth, marginHorizontal: 16, backgroundColor: '#DFE4D6' },
  nav: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4 },
  navItem: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, minHeight: 56 },
  navIconBox: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  navLabel: { fontSize: 12, fontWeight: '600', color: MUTED },
  navLabelStrong: { color: INK },
  centerButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: INK,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow(0.25, 8, 3),
  },
  offBadge: {
    position: 'absolute',
    top: 1,
    right: 1,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#D9822B',
    borderWidth: 2,
    borderColor: PAPER,
  },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FDFCF8',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#233E33',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  bottom: { position: 'absolute', gap: 12 },
  mapActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  grow: { flex: 1 },
  eyebrow: { fontSize: 9, fontWeight: '700', letterSpacing: 1.6, color: '#7B9165' },
  chevron: { fontSize: 23, color: '#7B9165' },
  copy: { fontSize: 14, lineHeight: 22, color: '#5E6E59' },
  hint: { fontSize: 12, lineHeight: 19, color: '#75806D' },
  error: { fontSize: 13, lineHeight: 20, color: '#A1392A' },
  groupRow: {
    paddingVertical: 18,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: '#EAEEDD',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  leaveText: { color: '#A1392A', fontSize: 14, fontWeight: '600' },
  rowLeave: { paddingHorizontal: 8, paddingVertical: 6 },
  groupRowText: { flex: 1, fontSize: 16, fontWeight: '600', color: '#233E33' },
  memberRow: { gap: 6, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#DFE4D6' },
  invite: { gap: 12, padding: 20, backgroundColor: '#EAEEDD', borderRadius: 18 },
  inviteCode: { fontSize: 25, fontWeight: '700', letterSpacing: 2, color: '#233E33' },
});
