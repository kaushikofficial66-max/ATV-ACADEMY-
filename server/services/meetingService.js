import ApiError from '../utils/ApiError.js';
import { getSetting } from './settingsService.js';
import { isZoomConfigured, createMeeting, updateMeeting, deleteMeeting, getMeetingStartUrl } from './zoomService.js';
import { isWebinarGgConfigured, createWebinar, updateWebinar, deleteWebinar, joinUrlFor as webinarJoinUrl } from './webinarGgService.js';

/**
 * One interface over the meeting platforms used by live classes and master classes:
 *   zoom        Zoom meeting or Zoom webinar (Server-to-Server OAuth app, Admin > Settings > Zoom)
 *   webinar_gg  webinar.gg webinar (API token, Admin > Settings > Meetings)
 *   manual      a link the admin pasted (no API calls)
 *
 * A "room" is { provider, type, id, joinUrl, hostUrl }. Callers map it to their own columns
 * (live_classes.zoom_* / master_classes.meeting_id, join_url, host_url).
 */

export const PROVIDERS = ['zoom', 'webinar_gg', 'manual'];
export const TYPES = ['meeting', 'webinar'];
export const PROVIDER_LABELS = { zoom: 'Zoom', webinar_gg: 'webinar.gg', manual: 'Own link' };

/** What the admin screens need to offer the platform choice. */
export const platformStatus = async () => ({
  default_provider: await getSetting('meeting_default_provider'),
  default_type: await getSetting('meeting_default_type'),
  zoom: await isZoomConfigured(),
  webinar_gg: await isWebinarGgConfigured()
});

const isConfigured = async (provider) => (provider === 'zoom' ? isZoomConfigured() : provider === 'webinar_gg' ? isWebinarGgConfigured() : true);

/**
 * Validates the admin's choice. Without a choice: a pasted link means "manual", otherwise the default platform
 * (or the first configured one). webinar.gg rooms are always webinars.
 */
export const resolveChoice = async ({ provider, type, joinUrl, requireLink = true } = {}) => {
  let chosen = provider || null;
  if (!chosen) {
    if (joinUrl) chosen = 'manual';
    else {
      const status = await platformStatus();
      chosen = [status.default_provider, 'zoom', 'webinar_gg'].find((p) => PROVIDERS.includes(p) && p !== 'manual' && status[p]) || 'manual';
    }
  }
  if (!PROVIDERS.includes(chosen)) throw ApiError.badRequest(`Unknown meeting platform "${chosen}". Use zoom, webinar_gg or manual.`);
  if (!(await isConfigured(chosen))) {
    throw ApiError.badRequest(`${PROVIDER_LABELS[chosen]} is not configured. Set it up in Admin > Settings (${chosen === 'zoom' ? 'Zoom' : 'Meetings'}), or choose another platform.`);
  }
  let kind = type || (await getSetting('meeting_default_type')) || 'meeting';
  if (!TYPES.includes(kind)) throw ApiError.badRequest('Meeting type must be "meeting" or "webinar".');
  if (chosen === 'webinar_gg') kind = 'webinar';
  if (chosen === 'manual' && !joinUrl && requireLink) throw ApiError.badRequest('Paste the meeting link, or choose Zoom / webinar.gg to create the room automatically.');
  return { provider: chosen, type: kind };
};

/**
 * Creates the room. Returns { id, joinUrl, hostUrl, password, recordingStatus }.
 * recordingStatus 'pending' = the recording will be copied to Vimeo after the class.
 */
export const createRoom = async ({ provider, type }, { title, description, start, end, timezone, password, joinUrl }) => {
  if (provider === 'zoom') {
    const z = await createMeeting({ title, description, scheduled_start: start, scheduled_end: end, timezone, password, kind: type });
    return { id: z.zoom_meeting_id, joinUrl: z.zoom_join_url, hostUrl: z.zoom_start_url, password: z.password, recordingStatus: z.recording_status };
  }
  if (provider === 'webinar_gg') {
    const w = await createWebinar({ title, description, start, end, timezone });
    // webinar.gg reports the recording by webhook (webinar.recording.created).
    return { id: w.id, joinUrl: w.url, hostUrl: w.url, password: null, recordingStatus: 'pending' };
  }
  return { id: null, joinUrl: joinUrl || null, hostUrl: joinUrl || null, password: password || null, recordingStatus: 'none' };
};

/** Pushes a new title / time to the platform. Returns { ok, error? } and never throws for platform refusals. */
export const updateRoom = async (room, { title, description, start, end, timezone, ensureRecording = false }) => {
  if (!room.id || room.provider === 'manual') return { ok: true };
  try {
    if (room.provider === 'zoom') {
      if (!(await isZoomConfigured())) return { ok: false, error: 'Zoom is not configured any more.' };
      await updateMeeting(room.id, { title, description, scheduled_start: start, scheduled_end: end, timezone, ensureRecording, kind: room.type });
      return { ok: true };
    }
    if (!(await isWebinarGgConfigured())) return { ok: false, error: 'webinar.gg is not configured any more.' };
    return await updateWebinar(room.id, { title, description, start, end, timezone });
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/** Deletes the room on its platform. Returns { ok, error? }; never throws. */
export const deleteRoom = async (room) => {
  if (!room.id || room.provider === 'manual') return { ok: true };
  try {
    if (room.provider === 'zoom') {
      if (!(await isZoomConfigured())) return { ok: false, error: 'Zoom is not configured.' };
      await deleteMeeting(room.id, room.type);
      return { ok: true };
    }
    if (!(await isWebinarGgConfigured())) return { ok: false, error: 'webinar.gg is not configured.' };
    return await deleteWebinar(room.id);
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/**
 * Link for the host. Zoom: a fresh start link (they expire). webinar.gg: the webinar page - the host opens it
 * signed in to their webinar.gg account. Own link: the link itself.
 */
export const hostUrlFor = async (room) => {
  if (room.provider === 'zoom' && room.id && (await isZoomConfigured())) {
    try {
      return { url: await getMeetingStartUrl(room.id, room.type), refreshed: true };
    } catch (error) {
      console.warn(`[Meetings] could not refresh the Zoom start link of ${room.id}: ${error.message}`);
    }
  }
  return { url: room.hostUrl || room.joinUrl || null, refreshed: false };
};

/**
 * Link for one attendee: { first_name, last_name, email, phone }. webinar.gg links are personal and expire after a
 * few minutes, so this is only called when the person clicks "Join".
 */
export const joinUrlFor = async (room, person) => {
  if (room.provider === 'webinar_gg' && room.id) return (await webinarJoinUrl(room.id, person, { page: room.joinUrl })).url;
  if (!room.joinUrl) throw ApiError.badRequest('The meeting link has not been added yet. Please try again shortly.');
  return room.joinUrl;
};

/** live_classes row -> room */
export const roomOfLiveClass = (lc) => ({
  provider: lc.meeting_provider || (lc.zoom_meeting_id ? 'zoom' : 'manual'),
  type: lc.meeting_type || 'meeting',
  id: lc.zoom_meeting_id || null,
  joinUrl: lc.zoom_join_url || null,
  hostUrl: lc.zoom_start_url || null
});

/** master_classes row -> room */
export const roomOfMasterClass = (mc) => ({
  provider: mc.meeting_provider || 'manual',
  type: mc.meeting_type || 'webinar',
  id: mc.meeting_id || null,
  joinUrl: mc.join_url || null,
  hostUrl: mc.host_url || null
});

export default {
  PROVIDERS,
  TYPES,
  PROVIDER_LABELS,
  platformStatus,
  resolveChoice,
  createRoom,
  updateRoom,
  deleteRoom,
  hostUrlFor,
  joinUrlFor,
  roomOfLiveClass,
  roomOfMasterClass
};
