import { getMeeting } from "./ipc";

// A meeting can close and reopen while the last save is still in flight.
// Keep just the active reads and writes, never a cache of meeting contents.
interface Access {
  readers: number;
  writes: number;
  tail?: Promise<void>;
}
const meetings = new Map<string, Access>();

function access(id: string): Access {
  let slot = meetings.get(id);
  if (!slot) {
    slot = { readers: 0, writes: 0 };
    meetings.set(id, slot);
  }
  return slot;
}

export function pendingTranscriptWrite(id: string) {
  return meetings.get(id)?.tail;
}

export function enqueueTranscriptWrite<T>(id: string, write: () => Promise<T>): Promise<T> {
  const slot = access(id);
  slot.writes++;
  const previous = slot.tail;
  const result = (async () => {
    if (previous) await previous;
    return write();
  })();
  // Let a failed operation report its own error without blocking the next.
  const finish = () => {
    if (slot.tail !== tail) return;
    slot.tail = undefined;
    if (!slot.readers) meetings.delete(id);
  };
  const tail = result.then(finish, finish);
  slot.tail = tail;
  return result;
}

export function readMeetingAfterEdits(id: string) {
  return readAfterTranscriptWrites(id, () => getMeeting(id));
}

/** Both the transcript and the version label must reflect all overlapping edits and switches. */
export async function readAfterTranscriptWrites<T>(id: string, read: () => Promise<T>) {
  const slot = access(id);
  slot.readers++;
  try {
    for (;;) {
      while (slot.tail) await slot.tail;
      const version = slot.writes;
      const value = await read();
      if (slot.writes === version) return value;
    }
  } finally {
    slot.readers--;
    if (!slot.readers && !slot.tail) meetings.delete(id);
  }
}
