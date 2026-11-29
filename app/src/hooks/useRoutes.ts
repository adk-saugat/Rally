import { useEffect, useRef, useState } from 'react';
import { computeRoute, type Destination, type LatLng } from '../services/destination';
import { ApiError } from '../services/http';
import { useSession } from '../session/SessionProvider';
import { decodePolyline, distanceMeters } from '../utils/polyline';

export type Traveler = LatLng & { id: string };
export type TravelerRoute = {
  coordinates: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
  arrived: boolean;
};

// Every request is a billed Google Routes call, so routes are only refreshed when
// someone has actually moved away from where their current route started.
const REROUTE_AFTER_METERS = 150;
const MIN_REQUEST_GAP_MS = 20000;
const RATE_LIMIT_BACKOFF_MS = 60000;
const ARRIVED_WITHIN_METERS = 40;
const RECHECK_MS = 15000;

type Bookkeeping = { origin: LatLng; destinationKey: string; requestedAt: number };

/** Road routes from each traveler to the group's destination, via the Rally gateway. */
export default function useRoutes(destination: Destination | null, travelers: Traveler[]) {
  const { session } = useSession();
  const [routes, setRoutes] = useState<Record<string, TravelerRoute>>({});
  const routesRef = useRef(routes);
  routesRef.current = routes;
  const [message, setMessage] = useState('');
  const latest = useRef(travelers);
  latest.current = travelers;
  const book = useRef<Record<string, Bookkeeping>>({});
  const inFlight = useRef(new Set<string>());
  const pausedUntil = useRef(0);
  const disabled = useRef(false);
  const [tick, setTick] = useState(0);

  const destinationKey = destination ? `${destination.latitude},${destination.longitude}` : '';
  // ~10 m precision: smaller GPS jitter doesn't re-run the check.
  const travelersKey = travelers
    .map((t) => `${t.id}:${t.latitude.toFixed(4)},${t.longitude.toFixed(4)}`)
    .join('|');

  useEffect(() => {
    book.current = {};
    disabled.current = false;
    setRoutes({});
    setMessage('');
  }, [destinationKey]);

  useEffect(() => {
    if (!destinationKey) return;
    const timer = setInterval(() => setTick((value) => value + 1), RECHECK_MS);
    return () => clearInterval(timer);
  }, [destinationKey]);

  useEffect(() => {
    if (!destination || !session || disabled.current) return;
    const target: LatLng = { latitude: destination.latitude, longitude: destination.longitude };
    const now = Date.now();
    const present = new Set(latest.current.map((t) => t.id));

    setRoutes((current) => {
      const kept = Object.fromEntries(Object.entries(current).filter(([id]) => present.has(id)));
      return Object.keys(kept).length === Object.keys(current).length ? current : kept;
    });

    for (const traveler of latest.current) {
      const origin: LatLng = { latitude: traveler.latitude, longitude: traveler.longitude };
      if (distanceMeters(origin, target) <= ARRIVED_WITHIN_METERS) {
        setRoutes((current) =>
          current[traveler.id]?.arrived
            ? current
            : {
                ...current,
                [traveler.id]: {
                  coordinates: [],
                  distanceMeters: 0,
                  durationSeconds: 0,
                  arrived: true,
                },
              },
        );
        continue;
      }
      const previous = book.current[traveler.id];
      const fresh =
        previous?.destinationKey === destinationKey &&
        !routesRef.current[traveler.id]?.arrived &&
        distanceMeters(previous.origin, origin) < REROUTE_AFTER_METERS;
      if (fresh || inFlight.current.has(traveler.id) || now < pausedUntil.current) continue;
      if (
        previous?.destinationKey === destinationKey &&
        now - previous.requestedAt < MIN_REQUEST_GAP_MS
      )
        continue;

      inFlight.current.add(traveler.id);
      book.current[traveler.id] = { origin, destinationKey, requestedAt: now };
      computeRoute(session.token, origin, target)
        .then((route) => {
          if (book.current[traveler.id]?.destinationKey !== destinationKey) return;
          setRoutes((current) => ({
            ...current,
            [traveler.id]: route
              ? {
                  coordinates: decodePolyline(route.polyline),
                  distanceMeters: route.distance_meters,
                  durationSeconds: route.duration_seconds,
                  arrived: false,
                }
              : { coordinates: [], distanceMeters: 0, durationSeconds: 0, arrived: false },
          }));
          setMessage(route ? '' : 'No road route found to the destination.');
        })
        .catch((error) => {
          // Let the next check retry: forget this attempt's origin but keep its time.
          const entry = book.current[traveler.id];
          if (entry) entry.origin = { latitude: 0, longitude: 0 };
          if (error instanceof ApiError && error.status === 503) {
            disabled.current = true;
            setMessage('Routes aren’t set up on the server yet (GOOGLE_ROUTES_API_KEY).');
          } else if (error instanceof ApiError && error.status === 429) {
            pausedUntil.current = Date.now() + RATE_LIMIT_BACKOFF_MS;
            setMessage('Too many route updates. Retrying in a minute.');
          } else setMessage('Could not load a route. Retrying shortly.');
        })
        .finally(() => inFlight.current.delete(traveler.id));
    }
    // travelersKey/tick stand in for `travelers` so jitter and re-renders don't re-run this.
  }, [destinationKey, travelersKey, tick, session]);

  return { routes, message };
}
