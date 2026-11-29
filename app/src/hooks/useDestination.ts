import { useEffect, useState } from 'react';
import {
  getDestination,
  setDestination,
  type Destination,
  type LatLng,
} from '../services/destination';
import { ApiError } from '../services/http';
import { useSession } from '../session/SessionProvider';

// Changes the creator makes show up for everyone within this long.
const POLL_MS = 10000;

/**
 * The group's shared destination, kept in sync with the server while Rally is open.
 * It's chosen when the group is created; afterwards only the creator can change it
 * (`canEdit`), and it can't be removed.
 */
export default function useDestination(groupID: string | undefined, active: boolean) {
  const { session, expire } = useSession();
  const [destination, setCurrent] = useState<Destination | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    setCurrent(null);
    setCanEdit(false);
    setMessage('');
  }, [groupID]);

  useEffect(() => {
    if (!groupID || !session || !active) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const next = await getDestination(session!.token, groupID!, controller.signal);
        if (controller.signal.aborted) return;
        setCanEdit(next.canEdit);
        setCurrent((current) =>
          current?.updated_at_unix_ms === next.destination?.updated_at_unix_ms
            ? current
            : next.destination,
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          expire();
          return;
        }
        // Transient failures are retried on the next poll.
      }
      timer = setTimeout(load, POLL_MS);
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [groupID, session, active, expire]);

  async function set(place: LatLng & { name: string }): Promise<boolean> {
    if (!groupID || !session || busy) return false;
    setBusy(true);
    setMessage('');
    try {
      setCurrent(await setDestination(session.token, groupID, place));
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) expire();
      else if (error instanceof ApiError && error.status === 403)
        setMessage('Only the person who created this group can change its destination.');
      else
        setMessage(
          error instanceof Error && error.message
            ? error.message
            : 'Could not change the destination. Try again.',
        );
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { destination, canEdit, busy, message, setMessage, set };
}
