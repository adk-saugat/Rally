import { request } from './http';

export type Destination = {
  name: string;
  latitude: number;
  longitude: number;
  set_by_user_id: string;
  updated_at_unix_ms: number;
};

export type Route = {
  distance_meters: number;
  duration_seconds: number;
  /** Google encoded polyline; decode with utils/polyline. */
  polyline: string;
};

export type LatLng = { latitude: number; longitude: number };

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') throw new Error('Unexpected response.');
  return value as Record<string, unknown>;
}

function parseDestination(value: unknown): Destination | null {
  if (value === null || value === undefined) return null;
  const data = record(value);
  if (
    typeof data.name !== 'string' ||
    typeof data.latitude !== 'number' ||
    typeof data.longitude !== 'number' ||
    typeof data.set_by_user_id !== 'string' ||
    typeof data.updated_at_unix_ms !== 'number'
  )
    throw new Error('Unexpected destination response.');
  return {
    name: data.name,
    latitude: data.latitude,
    longitude: data.longitude,
    set_by_user_id: data.set_by_user_id,
    updated_at_unix_ms: data.updated_at_unix_ms,
  };
}

const path = (groupID: string) => `/groups/${encodeURIComponent(groupID)}/destination`;

/** The group's destination, and whether you (its creator) may change it. */
export async function getDestination(
  token: string,
  groupID: string,
  signal?: AbortSignal,
): Promise<{ destination: Destination | null; canEdit: boolean }> {
  const data = record(await request(path(groupID), { token, signal }));
  return { destination: parseDestination(data.destination), canEdit: data.can_edit === true };
}

export async function setDestination(
  token: string,
  groupID: string,
  place: LatLng & { name: string },
): Promise<Destination> {
  const destination = parseDestination(
    record(
      await request(path(groupID), {
        method: 'PUT',
        token,
        body: { name: place.name, latitude: place.latitude, longitude: place.longitude },
      }),
    ).destination,
  );
  if (!destination) throw new Error('Unexpected destination response.');
  return destination;
}

/** Asks the Rally gateway (which holds the Google key) for a route. Null if none exists. */
export async function computeRoute(
  token: string,
  origin: LatLng,
  destination: LatLng,
  signal?: AbortSignal,
): Promise<Route | null> {
  const data = record(
    await request('/routes', {
      method: 'POST',
      token,
      signal,
      body: {
        origin: { latitude: origin.latitude, longitude: origin.longitude },
        destination: { latitude: destination.latitude, longitude: destination.longitude },
        mode: 'DRIVE',
      },
    }),
  );
  if (data.route === null || data.route === undefined) return null;
  const route = record(data.route);
  if (
    typeof route.distance_meters !== 'number' ||
    typeof route.duration_seconds !== 'number' ||
    typeof route.polyline !== 'string'
  )
    throw new Error('Unexpected route response.');
  return {
    distance_meters: route.distance_meters,
    duration_seconds: route.duration_seconds,
    polyline: route.polyline,
  };
}
