import { forwardRef } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE, type LatLng } from 'react-native-maps';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { Destination } from '../services/destination';
import type { Position } from '../hooks/useDeviceLocation';
import type { MemberLocation } from '../utils/locations';
import type { Member } from '../services/groups';
import { initial, lastSeen, memberColor, STALE_AFTER_MS, STALE_COLOR } from '../utils/members';

const expoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const nativeConfigured = Constants.expoConfig?.extra?.mapsConfigured?.[Platform.OS] === true;
// Expo Go includes Apple Maps on iOS; Google Maps remains the native-build provider.
const useAppleMaps = Platform.OS === 'ios' && expoGo;
const googleMapAvailable =
  Platform.OS !== 'web' && (expoGo ? Platform.OS === 'android' : nativeConfigured);

export function cameraRegion(point: LatLng) {
  return {
    latitude: point.latitude,
    longitude: point.longitude,
    latitudeDelta: 0.003,
    longitudeDelta: 0.003,
  };
}

type RallyMapProps = {
  locationEnabled: boolean;
  position: Position | null;
  points: MemberLocation[];
  members: Member[];
  now: number;
  onReady: () => void;
  bottomPadding: number;
  destination: Destination | null;
  routes: { id: string; coordinates: LatLng[]; color: string }[];
  onLongPress: (coordinate: LatLng) => void;
};

export const YOU_COLOR = '#1A73E8';

const RallyMap = forwardRef<MapView, RallyMapProps>(function RallyMap(
  {
    locationEnabled,
    position,
    points,
    members,
    now,
    onReady,
    bottomPadding,
    destination,
    routes,
    onLongPress,
  },
  ref,
) {
  if (!useAppleMaps && !googleMapAvailable) {
    return (
      <View style={styles.setup}>
        <Text style={styles.symbol}>◎</Text>
        <Text style={styles.setupTitle}>Your map is almost here.</Text>
        <Text style={styles.setupText}>
          Configure the Google Maps key for this platform and rebuild Rally. You can still create or
          join a group here.
        </Text>
      </View>
    );
  }
  return (
    <MapView
      ref={ref}
      style={styles.fill}
      provider={useAppleMaps ? undefined : PROVIDER_GOOGLE}
      initialRegion={
        position
          ? cameraRegion(position)
          : { latitude: 39.5, longitude: -98.35, latitudeDelta: 35, longitudeDelta: 35 }
      }
      mapPadding={{ top: 135, right: 16, bottom: bottomPadding, left: 16 }}
      onMapReady={onReady}
      showsUserLocation={locationEnabled}
      showsMyLocationButton={false}
      showsCompass={false}
      toolbarEnabled={false}
      onLongPress={(event) => onLongPress(event.nativeEvent.coordinate)}
    >
      {routes.map((route) =>
        route.coordinates.length > 1 ? (
          <Polyline
            key={`route-${route.id}`}
            coordinates={route.coordinates}
            strokeColor={route.color}
            strokeWidth={5}
            lineCap="round"
            lineJoin="round"
            zIndex={1}
          />
        ) : null,
      )}
      {destination ? (
        <Marker
          key={`destination-${destination.updated_at_unix_ms}`}
          coordinate={destination}
          title={destination.name}
          description="Group destination"
          // Put the pin's tip on the coordinate (anchor: Google, centerOffset: Apple).
          anchor={{ x: 0.5, y: 1 }}
          centerOffset={{ x: 0, y: -34 }}
          zIndex={3}
        >
          <View style={styles.marker}>
            <View style={styles.markerLabel}>
              <Text style={styles.markerName} numberOfLines={1}>
                {destination.name}
              </Text>
            </View>
            <View style={styles.destinationPin}>
              <Ionicons name="flag" size={18} color="#FFFFFF" />
            </View>
            <View style={styles.destinationTip} />
          </View>
        </Marker>
      ) : null}
      {locationEnabled && position ? (
        // Label for the native blue dot. The transparent spacer matches the member
        // circle, so "You" sits under the dot exactly like other members' names.
        <Marker
          key="you"
          coordinate={position}
          anchor={{ x: 0.5, y: 0.3 }}
          centerOffset={{ x: 0, y: 12 }}
          tappable={false}
          zIndex={-1}
        >
          <View style={styles.marker} pointerEvents="none">
            <View style={styles.markerSpacer} />
            <View style={styles.markerLabel}>
              <Text style={[styles.markerName, styles.markerYou]}>You</Text>
            </View>
          </View>
        </Marker>
      ) : null}
      {points.map((point) => {
        const name =
          members.find((member) => member.user_id === point.user_id)?.first_name ?? 'Member';
        const stale = now - point.timestamp_unix_ms > STALE_AFTER_MS;
        const seen = lastSeen(point.timestamp_unix_ms, now);
        return (
          <Marker
            key={point.user_id}
            coordinate={point}
            title={name}
            description={stale ? `Last seen ${seen} · may have stopped sharing` : 'Sharing live'}
            // Put the circle (not the whole marker) on the coordinate.
            anchor={{ x: 0.5, y: 0.3 }}
            centerOffset={{ x: 0, y: 12 }}
          >
            <View style={styles.marker}>
              <View
                style={[
                  styles.markerDot,
                  { backgroundColor: stale ? STALE_COLOR : memberColor(point.user_id) },
                ]}
              >
                <Text style={styles.markerInitial}>{initial(name)}</Text>
              </View>
              <View style={styles.markerLabel}>
                <Text
                  style={[styles.markerName, stale && styles.markerNameStale]}
                  numberOfLines={1}
                >
                  {name}
                </Text>
              </View>
            </View>
          </Marker>
        );
      })}
    </MapView>
  );
});
export default RallyMap;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  marker: { alignItems: 'center', width: 96, gap: 3 },
  markerDot: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#233E33',
    shadowOpacity: 0.3,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  markerInitial: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  markerLabel: {
    maxWidth: 96,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: 'rgba(253, 252, 248, 0.95)',
  },
  markerName: { fontSize: 12, fontWeight: '700', color: '#233E33' },
  markerNameStale: { color: '#75806D' },
  markerSpacer: { width: 36, height: 36 },
  markerYou: { color: YOU_COLOR },
  destinationPin: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    backgroundColor: '#A1392A',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#233E33',
    shadowOpacity: 0.3,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  destinationTip: {
    width: 0,
    height: 0,
    marginTop: -3,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderTopWidth: 9,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: '#FFFFFF',
  },
  setup: {
    flex: 1,
    backgroundColor: '#E3EADA',
    justifyContent: 'center',
    paddingHorizontal: 36,
    paddingBottom: 100,
    alignItems: 'center',
  },
  symbol: { color: '#8DA576', fontSize: 80 },
  setupTitle: {
    fontSize: 25,
    lineHeight: 32,
    color: '#233E33',
    fontWeight: '700',
    textAlign: 'center',
  },
  setupText: {
    maxWidth: 400,
    marginTop: 14,
    fontSize: 15,
    lineHeight: 24,
    color: '#5B7058',
    textAlign: 'center',
  },
});
