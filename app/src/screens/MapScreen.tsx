import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import type MapView from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import BottomSheet from '../components/BottomSheet';
import Button from '../components/Button';
import FormField from '../components/FormField';
import RallyMap, { cameraRegion } from '../components/RallyMap';
import useDeviceLocation from '../hooks/useDeviceLocation';
import useGroups from '../hooks/useGroups';
import useLiveLocations from '../hooks/useLiveLocations';
import { useSession } from '../session/SessionProvider';
import type { Group } from '../services/groups';

type Panel = 'groups' | 'create' | 'join' | 'profile' | 'members' | 'leave' | 'location' | null;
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
};

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const { signOut, locationPromptPending, consumeLocationPrompt } = useSession();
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
    setValue('');
    setPanel(next);
  }
  function select(next: Group | null) {
    live.stop();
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

  async function submit() {
    if (panel !== 'create' && panel !== 'join') return;
    live.stop();
    if (await group.submit(panel, value)) setPanel(null);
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
        message: `Join ${group.selected.name} on Rally. Invite code: ${group.selected.inviteCode}`,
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
  const canStart =
    live.sharing || (!!location.position && group.verified && location.active && locationOn);
  const points = Object.values(live.points);
  const status = live.sharing
    ? live.status
    : live.status === 'Not sharing'
      ? 'Not sharing · only you see your location'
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
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="View group members"
                      onPress={() => open('members')}
                      style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
                    >
                      <Ionicons name="people-outline" size={20} color={INK} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={live.sharing ? 'Stop sharing' : 'Start sharing'}
                      accessibilityState={{ disabled: !canStart }}
                      disabled={!canStart}
                      onPress={live.sharing ? live.stop : live.start}
                      style={({ pressed }) => [
                        styles.sharePill,
                        live.sharing && styles.stopPill,
                        !canStart && styles.disabled,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Ionicons
                        name={live.sharing ? 'stop-circle-outline' : 'radio-outline'}
                        size={18}
                        color={live.sharing ? DANGER : PAPER}
                      />
                      <Text style={[styles.shareText, live.sharing && styles.stopText]}>
                        {live.sharing ? 'Stop' : 'Share'}
                      </Text>
                    </Pressable>
                  </>
                ) : null}
              </View>
              <View style={styles.divider} />
            </>
          ) : null}
          <View style={styles.nav}>
            <NavItem icon="people-circle-outline" label="Groups" onPress={() => open('groups')} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Create a group"
              onPress={() => open('create')}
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
        {(panel === 'create' || panel === 'join') && (
          <>
            <Text style={styles.copy}>
              {panel === 'create'
                ? 'Give your adventure a name. We’ll make an invite for your friends.'
                : 'Enter the invite code shared by someone in your group.'}
            </Text>
            <FormField
              label={panel === 'create' ? 'Group name' : 'Invite code'}
              value={value}
              onChangeText={setValue}
              editable={!group.busy}
              autoCapitalize={panel === 'join' ? 'characters' : 'sentences'}
              autoCorrect={panel !== 'join'}
              returnKeyType="go"
              onSubmitEditing={submit}
              maxLength={panel === 'create' ? 100 : 64}
            />
            <Button
              title={panel === 'create' ? 'Create group' : 'Join group'}
              onPress={submit}
              loading={group.busy}
              disabled={!group.ready || !value.trim()}
            />
          </>
        )}
        {panel === 'groups' && (
          <>
            <Text style={styles.copy}>
              Groups you’ve opened on this device. Creating, joining, or switching a group never
              starts location sharing.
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
            <Button title="Create group" onPress={() => open('create')} />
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
                  {group.selected.inviteCode}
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
                Live updates connect when you start sharing. Stopped members’ last positions may
                remain visible to peers until marked stale.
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
              Rally, so turn it on in Settings. Sharing with a group still stays off until you
              choose Start sharing.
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
              You’re signed in on this device. Your location is private until you choose a group and
              start sharing.
            </Text>
            <Text style={styles.hint}>
              Sharing pauses when Rally leaves the foreground. Tap Start sharing when you return.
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
  sharePill: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: INK,
  },
  stopPill: { backgroundColor: '#F8E9E6' },
  shareText: { fontSize: 14, fontWeight: '700', color: PAPER },
  stopText: { color: DANGER },
  disabled: { opacity: 0.4 },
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
