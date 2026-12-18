import { getSupabaseClient } from './supabaseClient';
import {
  deletePhotoObjectsFromStorage,
  getJakartaDateKey,
  resolveStorageUrl,
  uploadDataUrlWithPublicUrl,
} from './supabaseHelpers';
import { ApiError, isNetworkOrTimeoutError, toSupabaseHttpStatus } from '../utils/apiError';
import {
  Announcement,
  AnnouncementApprovalStatus,
  AnnouncementPriority,
  DEFAULT_FROZEN_FOOD_QUESTIONS,
  EmployeeCategory,
  EvalAttributes,
  EvalNeatness,
  EvalServiceBehavior,
  EvalWorkHours,
  EVENT_CATEGORY_OPTIONS,
  EventActivityPhoto,
  EventActivityRecord,
  EventActivityStatus,
  EventCategoryType,
  EventDailyActivityKind,
  EventMonthlyTarget,
  EventQuestionnaireConfig,
  EventQuestionType,
  EventScaleType,
  EventSurveyQuestion,
  EventSurveyResponse,
  getRoleRank,
  LeaderSpgAsmReviewStatus,
  LeaderSpgCompetitorInfo,
  LeaderSpgDailyReport,
  LeaderSpgEvaluationItem,
  LeaderSpgEventSummary,
  LeaderSpgFollowUpPriority,
  LeaderSpgFreezerIssueStatus,
  LeaderSpgPhotoItem,
  LeaderSpgRatingLevel,
  LeaderSpgStockIssueStatus,
  LeaderSpgStoreAvailStatus,
  LeaderSpgStoreCheckItem,
  LeaderSpgStorePlacement,
  LeaderSpgSubordinateAttendanceSnapshot,
  LeaderSpgSubordinateInfo,
  LeaderSpgSubordinateTarget,
  LeaderSubordinateEvaluation,
  SpgDailyAttendanceState,
  SpgSmdChecklist,
  SurveySubmissionSource,
  User,
  UserRole,
} from '../types';

export interface FieldModulesRouteContext {
  pathname: string;
  searchParams: URLSearchParams;
  method: string;
  bodyObj: any;
  authToken: string | null;
  verifySessionUser: (token: string | null) => Promise<User | null>;
  getScopedSubordinateIds: (viewer: User) => Promise<{
    allUsers: Array<{
      id: number;
      fullName: string;
      phone: string;
      role: UserRole;
      employeeCategory: EmployeeCategory;
      areaId: number | null;
      areaIds?: number[];
      areaName: string;
      leaderId: number | null;
      leaderName: string | null;
      isActive?: boolean;
    }>;
    manageableSubordinates: Array<{
      id: number;
      fullName: string;
      phone: string;
      role: UserRole;
      employeeCategory: EmployeeCategory;
      areaId: number | null;
      areaIds?: number[];
      areaName: string;
      leaderId: number | null;
      leaderName: string | null;
      isActive?: boolean;
    }>;
    viewerAreaIds?: number[];
    scopeDescription: string;
  }>;
  ApiError: new (message: string, status: number) => Error & { status: number };
}

// ==================== APP_SETTINGS JSON STORE KEYS ====================
const SPG_SMD_CHECKLIST_KEY = 'spg_smd_checklist_meta_v1';
const ANNOUNCEMENT_APPROVAL_KEY = 'announcement_approval_meta_v1';
const LEADER_EVAL_FALLBACK_KEY = 'leader_evaluations_v1';
const EVENT_QUESTIONNAIRE_KEY = 'event_questionnaire_config_v1';
const EVENT_ACTIVITIES_FALLBACK_KEY = 'event_activities_v1';
const EVENT_SURVEY_RESPONSES_FALLBACK_KEY = 'event_survey_responses_v1';
const EVENT_MONTHLY_TARGETS_KEY = 'event_monthly_targets_v1';
const LEADER_SPG_REPORTS_FALLBACK_KEY = 'leader_spg_daily_reports_v1';

async function readAppSettingJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', key)
      .maybeSingle();
    if (error || !data?.value) return fallback;
    const parsed = JSON.parse(String(data.value));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

async function writeAppSettingJson(key: string, value: unknown): Promise<void> {
  const supabase = getSupabaseClient();
  const payload = JSON.stringify(value);
  const { error } = await supabase.from('app_settings').upsert(
    {
      key,
      value: payload,
    },
    { onConflict: 'key' }
  );
  if (error) {
    throw new Error(error.message || `Gagal menyimpan pengaturan ${key}.`);
  }
}

function isMissingTableOrColumnError(err: any): boolean {
  const msg = String(err?.message || err?.details || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the') ||
    msg.includes('schema cache')
  );
}

function clampText(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .trim()
    .slice(0, maxLen);
}

function generateSessionCode(prefix = 'EV'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let rand = '';
  for (let i = 0; i < 6; i++) {
    rand += chars[Math.floor(Math.random() * chars.length)];
  }
  const now = new Date();
  const ym = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}`;
  return `${prefix}${ym}-${rand}`;
}

// ==================== 1. SPG & SMD CHECKLIST HELPERS ====================
export function sanitizeSpgSmdChecklist(raw: any): SpgSmdChecklist | null {
  if (!raw || typeof raw !== 'object') return null;
  const freezerStatus =
    raw.freezerStatus === 'Tidak Tersedia' ? 'Tidak Tersedia' : 'Tersedia';
  const freezerCondition =
    freezerStatus === 'Tersedia'
      ? raw.freezerCondition === 'Kurang Baik'
        ? 'Kurang Baik'
        : 'Baik'
      : '';
  const freezerTemp =
    freezerStatus === 'Tersedia'
      ? raw.freezerTemp === 'Tidak Baik'
        ? 'Tidak Baik'
        : 'Baik'
      : '';
  const bannerStatus =
    raw.bannerStatus === 'Belum Terpasang' ? 'Belum Terpasang' : 'Sudah Terpasang';
  const bannerCondition =
    bannerStatus === 'Sudah Terpasang'
      ? raw.bannerCondition === 'Kurang Baik'
        ? 'Kurang Baik'
        : 'Baik'
      : '';
  const stockStatus = raw.stockStatus === 'Kosong' ? 'Kosong' : 'Tersedia';
  const notes = clampText(raw.notes, 500);

  return {
    freezerStatus,
    freezerCondition,
    freezerTemp,
    bannerStatus,
    bannerCondition,
    stockStatus,
    notes,
  };
}

export async function loadSpgSmdChecklistMap(): Promise<Record<string, SpgSmdChecklist>> {
  return readAppSettingJson<Record<string, SpgSmdChecklist>>(SPG_SMD_CHECKLIST_KEY, {});
}

export function resolveSpgSmdChecklistFromRow(
  row: any,
  metaMap: Record<string, SpgSmdChecklist>
): SpgSmdChecklist | null {
  if (row?.spg_smd_checklist_json && typeof row.spg_smd_checklist_json === 'object') {
    return sanitizeSpgSmdChecklist(row.spg_smd_checklist_json);
  }
  if (typeof row?.spg_smd_checklist_json === 'string' && row.spg_smd_checklist_json.trim()) {
    try {
      return sanitizeSpgSmdChecklist(JSON.parse(row.spg_smd_checklist_json));
    } catch {
      // ignore
    }
  }
  const fromMap = metaMap[String(row?.id)];
  return fromMap ? sanitizeSpgSmdChecklist(fromMap) : null;
}

export async function persistSpgSmdChecklist(
  dailyReportId: number,
  checklist: SpgSmdChecklist | null
): Promise<void> {
  if (!dailyReportId || !checklist) return;
  const clean = sanitizeSpgSmdChecklist(checklist);
  if (!clean) return;

  // Attempt native column update (gracefully ignore if column not yet migrated)
  try {
    const supabase = getSupabaseClient();
    await supabase
      .from('daily_reports')
      .update({ spg_smd_checklist_json: clean })
      .eq('id', dailyReportId);
  } catch {
    // fallback handled below
  }

  // Always mirror in app_settings for guaranteed schema-resilient reads
  const current = await loadSpgSmdChecklistMap();
  current[String(dailyReportId)] = clean;
  await writeAppSettingJson(SPG_SMD_CHECKLIST_KEY, current);
}

export async function removeSpgSmdChecklistMeta(dailyReportId: number): Promise<void> {
  try {
    const current = await loadSpgSmdChecklistMap();
    if (String(dailyReportId) in current) {
      delete current[String(dailyReportId)];
      await writeAppSettingJson(SPG_SMD_CHECKLIST_KEY, current);
    }
  } catch {
    // ignore cleanup failure
  }
}

// ==================== 2. ANNOUNCEMENT APPROVAL META HELPERS ====================
export interface AnnouncementApprovalMeta {
  sourceType: 'super_admin' | 'event_team';
  approvalStatus: AnnouncementApprovalStatus;
  approvalNote: string;
  approvedBy: number | null;
  approvedByName: string;
  approvedAt: string | null;
  activeFrom: string;
  activeUntil: string;
  createdBy?: number | null;
}

export async function loadAnnouncementApprovalMetaMap(): Promise<
  Record<string, AnnouncementApprovalMeta>
> {
  return readAppSettingJson<Record<string, AnnouncementApprovalMeta>>(
    ANNOUNCEMENT_APPROVAL_KEY,
    {}
  );
}

export async function saveAnnouncementApprovalMeta(
  announcementId: number,
  meta: AnnouncementApprovalMeta
): Promise<void> {
  const current = await loadAnnouncementApprovalMetaMap();
  current[String(announcementId)] = meta;
  await writeAppSettingJson(ANNOUNCEMENT_APPROVAL_KEY, current);
}

export function mapAnnouncementWithApproval(
  row: any,
  metaMap: Record<string, AnnouncementApprovalMeta>
): Announcement {
  const meta = metaMap[String(row.id)];
  const sourceType: 'super_admin' | 'event_team' =
    row.source_type === 'event_team' || meta?.sourceType === 'event_team'
      ? 'event_team'
      : 'super_admin';
  const rawStatus = row.approval_status || meta?.approvalStatus;
  const approvalStatus: AnnouncementApprovalStatus =
    rawStatus === 'pending' || rawStatus === 'rejected' || rawStatus === 'approved'
      ? rawStatus
      : 'approved';

  return {
    id: Number(row.id),
    title: String(row.title || ''),
    content: String(row.content || ''),
    priority: (['Normal', 'Penting', 'Mendesak'].includes(row.priority)
      ? row.priority
      : 'Normal') as AnnouncementPriority,
    isPinned: Boolean(row.is_pinned),
    isActive: Boolean(row.is_active),
    authorName: row.users?.full_name || (sourceType === 'event_team' ? 'Tim Event' : 'Super Admin'),
    createdBy: row.created_by ? Number(row.created_by) : meta?.createdBy ?? null,
    sourceType,
    approvalStatus,
    approvalNote: String(row.approval_note || meta?.approvalNote || ''),
    approvedBy: row.approved_by ? Number(row.approved_by) : meta?.approvedBy ?? null,
    approvedByName: String(row.approved_by_name || meta?.approvedByName || ''),
    approvedAt: row.approved_at || meta?.approvedAt || null,
    activeFrom: String(row.active_from || meta?.activeFrom || ''),
    activeUntil: String(row.active_until || meta?.activeUntil || ''),
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  };
}

export function isAnnouncementVisibleToEmployees(ann: Announcement, todayKey: string): boolean {
  if (!ann.isActive) return false;
  if (ann.approvalStatus === 'pending' || ann.approvalStatus === 'rejected') return false;
  if (ann.activeFrom && /^\d{4}-\d{2}-\d{2}$/.test(ann.activeFrom) && todayKey < ann.activeFrom) {
    return false;
  }
  if (ann.activeUntil && /^\d{4}-\d{2}-\d{2}$/.test(ann.activeUntil) && todayKey > ann.activeUntil) {
    return false;
  }
  return true;
}

// ==================== 3. LEADER SUBORDINATE EVALUATION HELPERS ====================
function sanitizeEvaluationInput(raw: any): {
  neatness: EvalNeatness;
  attributes: EvalAttributes;
  workHours: EvalWorkHours;
  serviceBehavior: EvalServiceBehavior;
  notes: string;
} {
  return {
    neatness: raw?.neatness === 'Tidak Rapi' ? 'Tidak Rapi' : 'Rapi',
    attributes: raw?.attributes === 'Tidak Lengkap' ? 'Tidak Lengkap' : 'Lengkap',
    workHours: raw?.workHours === 'Tidak Disiplin' ? 'Tidak Disiplin' : 'Disiplin',
    serviceBehavior: raw?.serviceBehavior === 'Kurang' ? 'Kurang' : 'Baik',
    notes: clampText(raw?.notes, 500),
  };
}

async function loadAllLeaderEvaluations(): Promise<{
  rows: LeaderSubordinateEvaluation[];
  usingFallback: boolean;
}> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('leader_subordinate_evaluations')
    .select('*')
    .order('date_key', { ascending: false })
    .order('updated_at', { ascending: false });

  if (!error && Array.isArray(data)) {
    return {
      usingFallback: false,
      rows: data.map((r: any) => ({
        id: Number(r.id),
        dateKey: String(r.date_key),
        leaderId: Number(r.leader_id),
        leaderName: String(r.leader_name || ''),
        subordinateId: Number(r.subordinate_id),
        subordinateName: String(r.subordinate_name || ''),
        subordinateCategory: (r.subordinate_category || 'SPG/SPB') as EmployeeCategory,
        subordinateRole: (r.subordinate_role || 'Karyawan') as UserRole,
        areaId: r.area_id ? Number(r.area_id) : null,
        areaName: String(r.area_name || ''),
        neatness: r.neatness === 'Tidak Rapi' ? 'Tidak Rapi' : 'Rapi',
        attributes: r.attributes === 'Tidak Lengkap' ? 'Tidak Lengkap' : 'Lengkap',
        workHours: r.work_hours === 'Tidak Disiplin' ? 'Tidak Disiplin' : 'Disiplin',
        serviceBehavior: r.service_behavior === 'Kurang' ? 'Kurang' : 'Baik',
        notes: String(r.notes || ''),
        createdAt: r.created_at,
        updatedAt: r.updated_at || r.created_at,
      })),
    };
  }

  if (error && !isMissingTableOrColumnError(error)) {
    if (isNetworkOrTimeoutError(error)) throw error;
    throw new ApiError(error.message || 'Gagal memuat evaluasi tim.', toSupabaseHttpStatus(error, 400), {
      code: error.code,
      details: error.details,
      hint: error.hint,
    });
  }

  const fallbackList = await readAppSettingJson<LeaderSubordinateEvaluation[]>(
    LEADER_EVAL_FALLBACK_KEY,
    []
  );
  return {
    usingFallback: true,
    rows: Array.isArray(fallbackList) ? fallbackList : [],
  };
}

// ==================== 4. EVENT MODULE HELPERS ====================
function buildDefaultQuestionnaire(): EventQuestionnaireConfig {
  return {
    title: 'Kuesioner Pengunjung Frozen Food',
    subtitle: 'CV. Pangan Berkah Sentosa — Bantu kami meningkatkan kualitas rasa, kemasan, dan pelayanan produk frozen food.',
    questions: DEFAULT_FROZEN_FOOD_QUESTIONS.map((q) => ({
      ...q,
      options: [...q.options],
    })),
    updatedAt: new Date().toISOString(),
    updatedByName: 'Sistem Default',
  };
}

function sanitizeQuestionnaireConfig(raw: any, updatedByName: string): EventQuestionnaireConfig {
  const base = buildDefaultQuestionnaire();
  const title = clampText(raw?.title, 160) || base.title;
  const subtitle = clampText(raw?.subtitle, 300) || base.subtitle;
  const rawQuestions = Array.isArray(raw?.questions) ? raw.questions : base.questions;

  // Always preserve 10 structured question slots (1..10)
  const sanitizedQuestions: EventSurveyQuestion[] = [];
  for (let i = 0; i < 10; i++) {
    const q = rawQuestions[i] || base.questions[i];
    const type: EventQuestionType =
      q?.type === 'rating_scale' || q?.type === 'short_text' ? q.type : 'single_choice';
    const rawOpts = Array.isArray(q?.options) ? q.options : [];
    const options =
      type === 'short_text'
        ? []
        : rawOpts
            .map((o: any) => clampText(o, 100))
            .filter(Boolean)
            .slice(0, 8);
    sanitizedQuestions.push({
      id: `q${i + 1}`,
      order: i + 1,
      question: clampText(q?.question, 260) || base.questions[i].question,
      type,
      options:
        type !== 'short_text' && options.length < 2
          ? [...(base.questions[i].options.length >= 2 ? base.questions[i].options : ['Sangat Baik', 'Baik', 'Cukup', 'Kurang'])]
          : options,
      required: typeof q?.required === 'boolean' ? q.required : i < 9,
      isActive: typeof q?.isActive === 'boolean' ? q.isActive : true,
    });
  }

  return {
    title,
    subtitle,
    questions: sanitizedQuestions,
    updatedAt: new Date().toISOString(),
    updatedByName,
  };
}

async function loadQuestionnaireConfig(): Promise<EventQuestionnaireConfig> {
  const stored = await readAppSettingJson<EventQuestionnaireConfig | null>(
    EVENT_QUESTIONNAIRE_KEY,
    null
  );
  if (!stored || !Array.isArray(stored.questions) || stored.questions.length === 0) {
    return buildDefaultQuestionnaire();
  }
  return stored;
}

function normalizeEventActivityRow(r: any): EventActivityRecord {
  let photos: EventActivityPhoto[] = [];
  const rawPhotos =
    typeof r.photos_json === 'string'
      ? (() => {
          try {
            return JSON.parse(r.photos_json);
          } catch {
            return [];
          }
        })()
      : Array.isArray(r.photos_json)
      ? r.photos_json
      : Array.isArray(r.photos)
      ? r.photos
      : [];
  photos = rawPhotos
    .map((p: any) => {
      const fn = String(p?.photoFilename || p?.photo_filename || '').trim();
      const explicitUrl = String(p?.photoUrl || p?.photo_url || '').trim();
      const resolvedUrl = /^https?:\/\//i.test(explicitUrl)
        ? explicitUrl
        : fn
        ? resolveStorageUrl(fn)
        : '';
      return {
        photoFilename: fn,
        photoUrl: resolvedUrl,
        capturedAt: String(p?.capturedAt || r.created_at || new Date().toISOString()),
      };
    })
    .filter((p: EventActivityPhoto) => Boolean(p.photoUrl));

  const kind: EventDailyActivityKind =
    r.activity_kind === 'prepare' || r.activityKind === 'prepare'
      ? 'prepare'
      : r.activity_kind === 'proposal' || r.activityKind === 'proposal'
      ? 'proposal'
      : 'event';

  const scale: EventScaleType =
    r.event_scale === 'kecil' || r.eventScale === 'kecil'
      ? 'kecil'
      : r.event_scale === 'besar' || r.eventScale === 'besar'
      ? 'besar'
      : 'menengah';

  const status: EventActivityStatus =
    r.status === 'completed'
      ? 'completed'
      : r.status === 'ongoing'
      ? 'ongoing'
      : 'planned';

  const rawCat = String(r.event_category ?? r.eventCategory ?? '');
  const eventCategory: EventCategoryType | '' = (EVENT_CATEGORY_OPTIONS as readonly string[]).includes(rawCat)
    ? (rawCat as EventCategoryType)
    : '';

  return {
    id: Number(r.id),
    sessionCode: String(r.session_code || r.sessionCode || `EV-${r.id}`),
    userId: Number(r.user_id ?? r.userId ?? 0),
    userName: String(r.user_name ?? r.userName ?? ''),
    areaId: r.area_id !== undefined ? (r.area_id ? Number(r.area_id) : null) : r.areaId ?? null,
    areaName: String(r.area_name ?? r.areaName ?? ''),
    subAreaId:
      r.sub_area_id !== undefined
        ? r.sub_area_id
          ? Number(r.sub_area_id)
          : null
        : r.subAreaId ?? null,
    subAreaName: String(r.sub_area_name ?? r.subAreaName ?? ''),
    dateKey: String(r.date_key || r.dateKey || getJakartaDateKey()),
    activityKind: kind,
    eventCategory,
    customEventCategory: String(r.custom_event_category ?? r.customEventCategory ?? ''),
    title: String(r.title || ''),
    location: String(r.location || ''),
    eventScale: scale,
    estimatedReach: Math.max(0, Math.round(Number(r.estimated_reach ?? r.estimatedReach ?? 0))),
    status,
    actualParticipants: Math.max(
      0,
      Math.round(Number(r.actual_participants ?? r.actualParticipants ?? 0))
    ),
    summary: String(r.summary || ''),
    obstacles: String(r.obstacles || ''),
    suggestions: String(r.suggestions || ''),
    notes: String(r.notes || ''),
    photos,
    lat: r.lat !== null && r.lat !== undefined ? Number(r.lat) : null,
    lng: r.lng !== null && r.lng !== undefined ? Number(r.lng) : null,
    accuracy: r.accuracy !== null && r.accuracy !== undefined ? Number(r.accuracy) : null,
    createdAt: String(r.created_at || r.createdAt || new Date().toISOString()),
    updatedAt: String(r.updated_at || r.updatedAt || r.created_at || new Date().toISOString()),
  };
}

async function loadAllEventActivities(): Promise<{
  activities: EventActivityRecord[];
  usingFallback: boolean;
}> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('event_activities')
    .select('*')
    .order('date_key', { ascending: false })
    .order('created_at', { ascending: false });

  if (!error && Array.isArray(data)) {
    return {
      usingFallback: false,
      activities: data.map(normalizeEventActivityRow),
    };
  }
  if (error && !isMissingTableOrColumnError(error)) {
    if (isNetworkOrTimeoutError(error)) throw error;
    throw new ApiError(error.message || 'Gagal memuat kegiatan event.', toSupabaseHttpStatus(error, 400), {
      code: error.code,
      details: error.details,
      hint: error.hint,
    });
  }

  const fallback = await readAppSettingJson<EventActivityRecord[]>(
    EVENT_ACTIVITIES_FALLBACK_KEY,
    []
  );
  return {
    usingFallback: true,
    activities: (Array.isArray(fallback) ? fallback : [])
      .map(normalizeEventActivityRow)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

function parseSurveySubmissionSource(raw: unknown): SurveySubmissionSource {
  if (raw === 'event_team') return 'event_team';
  if (raw === 'spg') return 'spg';
  return 'visitor_qr';
}

function normalizeSurveyResponseRow(r: any): EventSurveyResponse {
  const rawAnswersObj: Record<string, any> =
    typeof r.answers_json === 'string'
      ? (() => {
          try {
            return JSON.parse(r.answers_json) || {};
          } catch {
            return {};
          }
        })()
      : r.answers_json && typeof r.answers_json === 'object'
      ? r.answers_json
      : r.answers && typeof r.answers === 'object'
      ? r.answers
      : {};

  const embeddedMeta =
    rawAnswersObj && typeof rawAnswersObj._meta === 'object' && rawAnswersObj._meta !== null
      ? rawAnswersObj._meta
      : {};

  const cleanAnswers: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawAnswersObj)) {
    if (k === '_meta') continue;
    if (v !== null && v !== undefined) {
      cleanAnswers[k] = String(v);
    }
  }

  const submissionSource = parseSurveySubmissionSource(
    r.submission_source ?? r.submissionSource ?? embeddedMeta.submissionSource
  );
  const submittedByUserIdRaw =
    r.submitted_by_user_id ?? r.submittedByUserId ?? embeddedMeta.submittedByUserId ?? null;
  const submittedByUserId =
    submittedByUserIdRaw !== null && submittedByUserIdRaw !== undefined && Number(submittedByUserIdRaw) > 0
      ? Number(submittedByUserIdRaw)
      : null;

  const areaIdRaw = r.area_id ?? r.areaId ?? embeddedMeta.areaId ?? null;
  const areaId =
    areaIdRaw !== null && areaIdRaw !== undefined && Number(areaIdRaw) > 0
      ? Number(areaIdRaw)
      : null;

  return {
    id: Number(r.id),
    sessionCode: String(r.session_code || r.sessionCode || 'GENERAL'),
    eventActivityId:
      r.event_activity_id !== undefined
        ? r.event_activity_id
          ? Number(r.event_activity_id)
          : null
        : r.eventActivityId ?? null,
    eventTitle: String(r.event_title || r.eventTitle || ''),
    respondentName: String(r.respondent_name || r.respondentName || 'Pengunjung'),
    respondentPhone: String(r.respondent_phone || r.respondentPhone || ''),
    respondentCategory: String(
      r.respondent_category ?? r.respondentCategory ?? embeddedMeta.respondentCategory ?? ''
    ),
    submissionSource,
    submittedByUserId,
    submittedByName: String(
      r.submitted_by_name ?? r.submittedByName ?? embeddedMeta.submittedByName ?? ''
    ),
    submittedByRole: (r.submitted_by_role ??
      r.submittedByRole ??
      embeddedMeta.submittedByRole ??
      undefined) as UserRole | undefined,
    submittedByCategory: (r.submitted_by_category ??
      r.submittedByCategory ??
      embeddedMeta.submittedByCategory ??
      undefined) as EmployeeCategory | undefined,
    areaId,
    areaName: String(r.area_name ?? r.areaName ?? embeddedMeta.areaName ?? ''),
    locationContext: String(
      r.location_context ?? r.locationContext ?? embeddedMeta.locationContext ?? ''
    ),
    answers: cleanAnswers,
    dateKey: String(r.date_key || r.dateKey || getJakartaDateKey()),
    submittedAt: String(r.submitted_at || r.submittedAt || new Date().toISOString()),
  };
}

async function insertSurveyResponseResilient(params: {
  sessionCode: string;
  eventActivityId: number | null;
  eventTitle: string;
  respondentName: string;
  respondentPhone: string;
  respondentCategory: string;
  submissionSource: SurveySubmissionSource;
  submittedByUserId: number | null;
  submittedByName: string;
  submittedByRole?: UserRole;
  submittedByCategory?: EmployeeCategory;
  areaId: number | null;
  areaName: string;
  locationContext: string;
  cleanAnswers: Record<string, string>;
  dateKey: string;
  submittedAt: string;
  ApiError: new (message: string, status: number) => Error & { status: number };
}): Promise<EventSurveyResponse> {
  const supabase = getSupabaseClient();
  const answersWithMeta: Record<string, any> = {
    ...params.cleanAnswers,
    _meta: {
      submissionSource: params.submissionSource,
      respondentCategory: params.respondentCategory,
      submittedByUserId: params.submittedByUserId,
      submittedByName: params.submittedByName,
      submittedByRole: params.submittedByRole || '',
      submittedByCategory: params.submittedByCategory || '',
      areaId: params.areaId,
      areaName: params.areaName,
      locationContext: params.locationContext,
    },
  };

  const basePayload = {
    session_code: params.sessionCode,
    event_activity_id: params.eventActivityId,
    event_title: params.eventTitle,
    respondent_name: params.respondentName || 'Pengunjung',
    respondent_phone: params.respondentPhone,
    answers_json: answersWithMeta,
    date_key: params.dateKey,
    submitted_at: params.submittedAt,
  };

  const extendedPayload = {
    ...basePayload,
    respondent_category: params.respondentCategory,
    submission_source: params.submissionSource,
    submitted_by_user_id: params.submittedByUserId,
    submitted_by_name: params.submittedByName,
    submitted_by_role: params.submittedByRole || '',
    submitted_by_category: params.submittedByCategory || '',
    area_id: params.areaId,
    area_name: params.areaName,
    location_context: params.locationContext,
  };

  // Attempt 1: extended columns
  try {
    const res1 = await supabase
      .from('event_survey_responses')
      .insert(extendedPayload)
      .select()
      .single();
    if (!res1.error && res1.data) {
      return normalizeSurveyResponseRow(res1.data);
    }
    if (res1.error && !isMissingTableOrColumnError(res1.error)) {
      throw new params.ApiError(res1.error.message, 400);
    }
  } catch (err: any) {
    if (!isMissingTableOrColumnError(err)) throw err;
  }

  // Attempt 2: base columns (metadata safely preserved inside answers_json._meta)
  try {
    const res2 = await supabase
      .from('event_survey_responses')
      .insert(basePayload)
      .select()
      .single();
    if (!res2.error && res2.data) {
      return normalizeSurveyResponseRow(res2.data);
    }
    if (res2.error && !isMissingTableOrColumnError(res2.error)) {
      throw new params.ApiError(res2.error.message, 400);
    }
  } catch (err: any) {
    if (!isMissingTableOrColumnError(err)) throw err;
  }

  // Attempt 3: app_settings JSON fallback if table is missing
  const existing = await readAppSettingJson<EventSurveyResponse[]>(
    EVENT_SURVEY_RESPONSES_FALLBACK_KEY,
    []
  );
  const nextId = existing.reduce((mx, r) => Math.max(mx, Number(r.id || 0)), 0) + 1;
  const saved: EventSurveyResponse = {
    id: nextId,
    sessionCode: params.sessionCode,
    eventActivityId: params.eventActivityId,
    eventTitle: params.eventTitle,
    respondentName: params.respondentName || 'Pengunjung',
    respondentPhone: params.respondentPhone,
    respondentCategory: params.respondentCategory,
    submissionSource: params.submissionSource,
    submittedByUserId: params.submittedByUserId,
    submittedByName: params.submittedByName,
    submittedByRole: params.submittedByRole,
    submittedByCategory: params.submittedByCategory,
    areaId: params.areaId,
    areaName: params.areaName,
    locationContext: params.locationContext,
    answers: params.cleanAnswers,
    dateKey: params.dateKey,
    submittedAt: params.submittedAt,
  };
  await writeAppSettingJson(
    EVENT_SURVEY_RESPONSES_FALLBACK_KEY,
    [saved, ...existing].slice(0, 2000)
  );
  return saved;
}

async function loadAllSurveyResponses(): Promise<{
  responses: EventSurveyResponse[];
  usingFallback: boolean;
}> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('event_survey_responses')
    .select('*')
    .order('submitted_at', { ascending: false });

  if (!error && Array.isArray(data)) {
    return {
      usingFallback: false,
      responses: data.map(normalizeSurveyResponseRow),
    };
  }

  if (error && !isMissingTableOrColumnError(error)) {
    if (isNetworkOrTimeoutError(error)) throw error;
    throw new ApiError(error.message || 'Gagal memuat hasil survei.', toSupabaseHttpStatus(error, 400), {
      code: error.code,
      details: error.details,
      hint: error.hint,
    });
  }

  const fallback = await readAppSettingJson<EventSurveyResponse[]>(
    EVENT_SURVEY_RESPONSES_FALLBACK_KEY,
    []
  );
  return {
    usingFallback: true,
    responses: (Array.isArray(fallback) ? fallback : [])
      .map(normalizeSurveyResponseRow)
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)),
  };
}

async function loadEventMonthlyTarget(monthKey: string): Promise<EventMonthlyTarget> {
  const defaultTarget: EventMonthlyTarget = {
    monthKey,
    targetTotalEvents: 8,
    targetSmallCount: 4,
    targetMediumCount: 3,
    targetLargeCount: 1,
    notes: '',
  };

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('event_monthly_targets')
      .select('*')
      .eq('month_key', monthKey)
      .maybeSingle();

    if (!error && data) {
      return {
        monthKey: String(data.month_key),
        targetTotalEvents: Math.max(0, Math.round(Number(data.target_total_events || 0))),
        targetSmallCount: Math.max(0, Math.round(Number(data.target_small_count || 0))),
        targetMediumCount: Math.max(0, Math.round(Number(data.target_medium_count || 0))),
        targetLargeCount: Math.max(0, Math.round(Number(data.target_large_count || 0))),
        notes: String(data.notes || ''),
        updatedByName: String(data.updated_by_name || ''),
        updatedAt: data.updated_at || undefined,
      };
    }
  } catch {
    // fallback below
  }

  const allTargets = await readAppSettingJson<Record<string, EventMonthlyTarget>>(
    EVENT_MONTHLY_TARGETS_KEY,
    {}
  );
  return allTargets[monthKey] || defaultTarget;
}

async function saveEventMonthlyTarget(target: EventMonthlyTarget): Promise<EventMonthlyTarget> {
  try {
    const supabase = getSupabaseClient();
    const { error } = await supabase.from('event_monthly_targets').upsert(
      {
        month_key: target.monthKey,
        target_total_events: target.targetTotalEvents,
        target_small_count: target.targetSmallCount,
        target_medium_count: target.targetMediumCount,
        target_large_count: target.targetLargeCount,
        notes: target.notes,
        updated_by_name: target.updatedByName || '',
        updated_at: target.updatedAt || new Date().toISOString(),
      },
      { onConflict: 'month_key' }
    );
    if (!error) return target;
    if (!isMissingTableOrColumnError(error)) {
      if (isNetworkOrTimeoutError(error)) throw error;
      throw new ApiError(error.message || 'Gagal memuat target bulanan event.', toSupabaseHttpStatus(error, 400), {
        code: error.code,
        details: error.details,
        hint: error.hint,
      });
    }
  } catch (err: any) {
    if (!isMissingTableOrColumnError(err)) throw err;
  }

  const allTargets = await readAppSettingJson<Record<string, EventMonthlyTarget>>(
    EVENT_MONTHLY_TARGETS_KEY,
    {}
  );
  allTargets[target.monthKey] = target;
  await writeAppSettingJson(EVENT_MONTHLY_TARGETS_KEY, allTargets);
  return target;
}

function canManageEventModule(user: User): boolean {
  return user.employeeCategory === 'Event' || getRoleRank(user.role) >= 2;
}

// ==================== MAIN ROUTE DISPATCHER ====================
export async function handleFieldModulesRoute<T>(
  ctx: FieldModulesRouteContext
): Promise<{ handled: true; data: T } | { handled: false }> {
  const { pathname, searchParams, method, bodyObj, authToken, verifySessionUser, getScopedSubordinateIds, ApiError } = ctx;
  const supabase = getSupabaseClient();

  // ===== A. LEADER SUBORDINATE EVALUATIONS =====
  if ((pathname === '/api/leader/evaluations' || pathname === '/api/admin/evaluations') && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (getRoleRank(viewer.role) < 2) {
      throw new ApiError('Hanya Leader/SPV atau atasan berwenang yang dapat mengakses evaluasi tim.', 403);
    }

    const scope = await getScopedSubordinateIds(viewer);
    const allowedSubIdSet = new Set(scope.manageableSubordinates.map((s) => s.id));
    const startDate = searchParams.get('startDate') || '';
    const endDate = searchParams.get('endDate') || '';
    const subordinateIdFilter = Number(searchParams.get('subordinateId') || 0);

    const { rows } = await loadAllLeaderEvaluations();
    const filtered = rows.filter((ev) => {
      if (viewer.role !== 'Super Admin' && !allowedSubIdSet.has(ev.subordinateId) && ev.leaderId !== viewer.id) {
        return false;
      }
      if (startDate && ev.dateKey < startDate) return false;
      if (endDate && ev.dateKey > endDate) return false;
      if (subordinateIdFilter > 0 && ev.subordinateId !== subordinateIdFilter) return false;
      return true;
    });

    return {
      handled: true,
      data: {
        evaluations: filtered,
        subordinates: scope.manageableSubordinates,
        scopeDescription: scope.scopeDescription,
      } as T,
    };
  }

  if (pathname === '/api/leader/evaluations/batch' && method === 'POST') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (getRoleRank(viewer.role) < 2) {
      throw new ApiError('Hanya Leader/SPV atau atasan berwenang yang dapat mengisi evaluasi bawahan.', 403);
    }

    const scope = await getScopedSubordinateIds(viewer);
    const subMap = new Map(scope.manageableSubordinates.map((s) => [s.id, s]));
    const dateKey =
      bodyObj?.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(String(bodyObj.dateKey))
        ? String(bodyObj.dateKey)
        : getJakartaDateKey();

    const entries = Array.isArray(bodyObj?.entries) ? bodyObj.entries : [];
    if (entries.length === 0) {
      throw new ApiError('Minimal satu data evaluasi karyawan wajib dikirim.', 400);
    }

    const nowIso = new Date().toISOString();
    const validatedRecords: Array<{
      dateKey: string;
      leaderId: number;
      leaderName: string;
      subordinateId: number;
      subordinateName: string;
      subordinateCategory: EmployeeCategory;
      subordinateRole: UserRole;
      areaId: number | null;
      areaName: string;
      neatness: EvalNeatness;
      attributes: EvalAttributes;
      workHours: EvalWorkHours;
      serviceBehavior: EvalServiceBehavior;
      notes: string;
    }> = [];

    for (const item of entries) {
      const subId = Number(item?.subordinateId || 0);
      const sub = subMap.get(subId);
      if (!sub) {
        throw new ApiError('Terdapat karyawan di luar akses tim bawahan Anda.', 403);
      }
      if (sub.id === viewer.id) {
        throw new ApiError('Anda tidak dapat mengevaluasi diri sendiri.', 403);
      }
      const clean = sanitizeEvaluationInput(item);
      validatedRecords.push({
        dateKey,
        leaderId: viewer.id,
        leaderName: viewer.fullName,
        subordinateId: sub.id,
        subordinateName: sub.fullName,
        subordinateCategory: sub.employeeCategory,
        subordinateRole: sub.role,
        areaId: sub.areaId,
        areaName: sub.areaName,
        ...clean,
      });
    }

    // Attempt native table upsert first
    let usedFallback = false;
    try {
      const upsertRows = validatedRecords.map((r) => ({
        date_key: r.dateKey,
        leader_id: r.leaderId,
        leader_name: r.leaderName,
        subordinate_id: r.subordinateId,
        subordinate_name: r.subordinateName,
        subordinate_category: r.subordinateCategory,
        subordinate_role: r.subordinateRole,
        area_id: r.areaId,
        area_name: r.areaName,
        neatness: r.neatness,
        attributes: r.attributes,
        work_hours: r.workHours,
        service_behavior: r.serviceBehavior,
        notes: r.notes,
        updated_at: nowIso,
      }));
      const { error } = await supabase
        .from('leader_subordinate_evaluations')
        .upsert(upsertRows, { onConflict: 'date_key,leader_id,subordinate_id' });
      if (error) {
        if (isMissingTableOrColumnError(error)) {
          usedFallback = true;
        } else {
          throw new ApiError(error.message, 400);
        }
      }
    } catch (err: any) {
      if (isMissingTableOrColumnError(err)) {
        usedFallback = true;
      } else {
        throw err;
      }
    }

    if (usedFallback) {
      const existingList = await readAppSettingJson<LeaderSubordinateEvaluation[]>(
        LEADER_EVAL_FALLBACK_KEY,
        []
      );
      let nextId = existingList.reduce((mx, r) => Math.max(mx, Number(r.id || 0)), 0) + 1;
      const nextList = [...existingList];
      for (const rec of validatedRecords) {
        const idx = nextList.findIndex(
          (e) =>
            e.dateKey === rec.dateKey &&
            e.leaderId === rec.leaderId &&
            e.subordinateId === rec.subordinateId
        );
        if (idx >= 0) {
          nextList[idx] = {
            ...nextList[idx],
            ...rec,
            updatedAt: nowIso,
          };
        } else {
          nextList.unshift({
            id: nextId++,
            ...rec,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        }
      }
      await writeAppSettingJson(LEADER_EVAL_FALLBACK_KEY, nextList.slice(0, 1500));
    }

    return {
      handled: true,
      data: {
        ok: true,
        savedCount: validatedRecords.length,
        dateKey,
      } as T,
    };
  }

  const deleteEvalMatch = pathname.match(/^\/api\/leader\/evaluations\/(\d+)$/);
  if (deleteEvalMatch && method === 'DELETE') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (getRoleRank(viewer.role) < 2) throw new ApiError('Akses ditolak.', 403);
    const evalId = Number(deleteEvalMatch[1]);

    const { rows, usingFallback } = await loadAllLeaderEvaluations();
    const target = rows.find((r) => r.id === evalId);
    if (!target) throw new ApiError('Data evaluasi tidak ditemukan.', 404);
    if (viewer.role !== 'Super Admin' && target.leaderId !== viewer.id) {
      throw new ApiError('Anda hanya dapat menghapus evaluasi yang Anda buat.', 403);
    }

    if (usingFallback) {
      const nextList = rows.filter((r) => r.id !== evalId);
      await writeAppSettingJson(LEADER_EVAL_FALLBACK_KEY, nextList);
    } else {
      const { error } = await supabase
        .from('leader_subordinate_evaluations')
        .delete()
        .eq('id', evalId);
      if (error) throw new ApiError(error.message, 400);
    }
    return { handled: true, data: { ok: true } as T };
  }

  // ===== B. PUBLIC VISITOR EVENT QUESTIONNAIRE (NO LOGIN REQUIRED) =====
  if (pathname === '/api/public/event-survey' && method === 'GET') {
    const code = clampText(searchParams.get('code'), 40).toUpperCase();
    const [questionnaire, actResult] = await Promise.all([
      loadQuestionnaireConfig(),
      loadAllEventActivities(),
    ]);

    const matchedActivity = code
      ? actResult.activities.find((a) => a.sessionCode.toUpperCase() === code) || null
      : null;

    if (code && !matchedActivity && code !== 'GENERAL') {
      throw new ApiError('Kode sesi acara kuesioner tidak ditemukan atau sudah tidak aktif.', 404);
    }

    return {
      handled: true,
      data: {
        sessionCode: matchedActivity ? matchedActivity.sessionCode : 'GENERAL',
        eventTitle: matchedActivity
          ? matchedActivity.title
          : 'Kuesioner Pengunjung Frozen Food — CV. Pangan Berkah Sentosa',
        eventLocation: matchedActivity?.location || '',
        eventCategory:
          matchedActivity?.eventCategory === 'Lainnya'
            ? matchedActivity.customEventCategory || 'Lainnya'
            : matchedActivity?.eventCategory || '',
        eventDateKey: matchedActivity?.dateKey || getJakartaDateKey(),
        questionnaire: {
          ...questionnaire,
          questions: questionnaire.questions.filter((q) => q.isActive),
        },
      } as T,
    };
  }

  if (pathname === '/api/public/event-survey/submit' && method === 'POST') {
    const code = clampText(bodyObj?.sessionCode || 'GENERAL', 40).toUpperCase();
    const respondentName = clampText(bodyObj?.respondentName, 120);
    const respondentPhone = clampText(bodyObj?.respondentPhone, 30);
    const respondentCategory = clampText(bodyObj?.respondentCategory, 60);
    const rawAnswers = bodyObj?.answers && typeof bodyObj.answers === 'object' ? bodyObj.answers : {};

    const [questionnaire, actResult] = await Promise.all([
      loadQuestionnaireConfig(),
      loadAllEventActivities(),
    ]);

    const matchedActivity =
      code && code !== 'GENERAL'
        ? actResult.activities.find((a) => a.sessionCode.toUpperCase() === code) || null
        : null;

    if (code !== 'GENERAL' && !matchedActivity) {
      throw new ApiError('Sesi acara kuesioner tidak valid.', 404);
    }

    const activeQuestions = questionnaire.questions.filter((q) => q.isActive);
    const cleanAnswers: Record<string, string> = {};
    for (const q of activeQuestions) {
      const val = clampText(rawAnswers[q.id], 400);
      if (q.required && !val) {
        throw new ApiError(`Pertanyaan #${q.order} wajib diisi sebelum mengirim.`, 400);
      }
      if (val) {
        if (q.type !== 'short_text' && q.options.length > 0 && !q.options.includes(val)) {
          throw new ApiError(`Pilihan jawaban untuk pertanyaan #${q.order} tidak valid.`, 400);
        }
        cleanAnswers[q.id] = val;
      }
    }

    const nowIso = new Date().toISOString();
    const dateKey = getJakartaDateKey(nowIso);
    const eventTitle = matchedActivity
      ? matchedActivity.title
      : 'Kuesioner Umum Frozen Food';

    const savedResponse = await insertSurveyResponseResilient({
      sessionCode: matchedActivity ? matchedActivity.sessionCode : 'GENERAL',
      eventActivityId: matchedActivity ? matchedActivity.id : null,
      eventTitle,
      respondentName: respondentName || 'Pengunjung',
      respondentPhone,
      respondentCategory,
      submissionSource: 'visitor_qr',
      submittedByUserId: null,
      submittedByName: '',
      areaId: matchedActivity?.areaId ?? null,
      areaName: matchedActivity?.areaName || '',
      locationContext: matchedActivity?.location || '',
      cleanAnswers,
      dateKey,
      submittedAt: nowIso,
      ApiError,
    });

    return {
      handled: true,
      data: {
        ok: true,
        response: savedResponse,
      } as T,
    };
  }

  // ===== B2. ASSISTED SURVEY INPUT (MEWAKILI RESPONDEN OLEH TIM EVENT & SPG) =====
  if (pathname === '/api/event/survey/assisted-context' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    const isAllowed =
      viewer.employeeCategory === 'Event' ||
      viewer.employeeCategory === 'SPG/SPB' ||
      viewer.employeeCategory === 'SMD' ||
      viewerRank >= 2;
    if (!isAllowed) {
      throw new ApiError(
        'Fitur input kuesioner mewakili responden hanya tersedia untuk Tim Event, SPG/SMD, atau atasan berwenang.',
        403
      );
    }

    const todayKey = getJakartaDateKey();
    const [questionnaire, respRes, actRes] = await Promise.all([
      loadQuestionnaireConfig(),
      loadAllSurveyResponses(),
      loadAllEventActivities(),
    ]);

    const myResponses = respRes.responses.filter(
      (r) => Number(r.submittedByUserId) === Number(viewer.id)
    );
    const todayCount = myResponses.filter((r) => r.dateKey === todayKey).length;

    // Provide relevant recent sessions (for Event Team or superiors/admins)
    const activeSessions =
      viewer.employeeCategory === 'Event' || viewerRank >= 2
        ? actRes.activities
            .filter((a) => viewerRank >= 6 || a.userId === viewer.id || a.areaId === viewer.areaId)
            .slice(0, 40)
            .map((a) => ({
              id: a.id,
              sessionCode: a.sessionCode,
              title: a.title,
              location: a.location,
              dateKey: a.dateKey,
              areaName: a.areaName,
            }))
        : [];

    return {
      handled: true,
      data: {
        questionnaire,
        activeQuestions: questionnaire.questions.filter((q) => q.isActive),
        recentResponses: myResponses.slice(0, 50),
        todayCount,
        totalMyCount: myResponses.length,
        activeSessions,
        defaultSource:
          viewer.employeeCategory === 'SPG/SPB' || viewer.employeeCategory === 'SMD'
            ? 'spg'
            : 'event_team',
      } as T,
    };
  }

  if (pathname === '/api/event/survey/assisted' && method === 'POST') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    const isSpgOrSmd =
      viewer.employeeCategory === 'SPG/SPB' || viewer.employeeCategory === 'SMD';
    const isEventTeam = viewer.employeeCategory === 'Event';
    const isAdminOrSuperAdmin = viewerRank >= 6;
    const isLeaderOrSuperior = viewerRank >= 2;

    if (!isSpgOrSmd && !isEventTeam && !isLeaderOrSuperior) {
      throw new ApiError(
        'Anda tidak memiliki izin mengisi kuesioner mewakili responden.',
        403
      );
    }

    // Authoritatively derive submissionSource from authenticated role/category
    let submissionSource: SurveySubmissionSource = 'event_team';
    if (isSpgOrSmd && !isAdminOrSuperAdmin) {
      submissionSource = 'spg';
    } else if (isEventTeam && !isAdminOrSuperAdmin) {
      submissionSource = 'event_team';
    } else {
      // Leader/SPV/Admin/Super Admin can specify mode ('spg' when previewing SPG form, or 'event_team')
      submissionSource = bodyObj?.submissionSource === 'spg' ? 'spg' : 'event_team';
    }

    const rawCode = clampText(bodyObj?.sessionCode || '', 40).toUpperCase();
    const respondentName = clampText(bodyObj?.respondentName, 120);
    const respondentPhone = clampText(bodyObj?.respondentPhone, 30);
    const respondentCategory = clampText(bodyObj?.respondentCategory, 60);
    const locationContext = clampText(bodyObj?.locationContext, 180);
    const rawAnswers = bodyObj?.answers && typeof bodyObj.answers === 'object' ? bodyObj.answers : {};

    const [questionnaire, actResult] = await Promise.all([
      loadQuestionnaireConfig(),
      loadAllEventActivities(),
    ]);

    const matchedActivity =
      rawCode && rawCode !== 'GENERAL' && rawCode !== 'SPG-STORE'
        ? actResult.activities.find((a) => a.sessionCode.toUpperCase() === rawCode) || null
        : null;

    const activeQuestions = questionnaire.questions.filter((q) => q.isActive);
    if (activeQuestions.length === 0) {
      throw new ApiError('Belum ada pertanyaan kuesioner yang aktif.', 400);
    }

    const cleanAnswers: Record<string, string> = {};
    for (const q of activeQuestions) {
      const val = clampText(rawAnswers[q.id], 400);
      if (q.required && !val) {
        throw new ApiError(`Pertanyaan #${q.order} wajib diisi sebelum menyimpan.`, 400);
      }
      if (val) {
        if (q.type !== 'short_text' && q.options.length > 0 && !q.options.includes(val)) {
          throw new ApiError(`Pilihan jawaban untuk pertanyaan #${q.order} tidak valid.`, 400);
        }
        cleanAnswers[q.id] = val;
      }
    }

    const nowIso = new Date().toISOString();
    const dateKey =
      bodyObj?.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(String(bodyObj.dateKey))
        ? String(bodyObj.dateKey)
        : getJakartaDateKey(nowIso);

    const finalSessionCode = matchedActivity
      ? matchedActivity.sessionCode
      : submissionSource === 'spg'
      ? 'SPG-STORE'
      : 'GENERAL';

    const finalLocation = locationContext || matchedActivity?.location || '';
    const finalEventTitle = matchedActivity
      ? matchedActivity.title
      : submissionSource === 'spg'
      ? finalLocation
        ? `Kuesioner SPG — ${finalLocation}`
        : `Kuesioner SPG (${viewer.areaName || 'Lapangan'})`
      : finalLocation
      ? `Kuesioner Event — ${finalLocation}`
      : 'Kuesioner Umum Frozen Food';

    const finalAreaId = matchedActivity?.areaId ?? viewer.areaId ?? null;
    const finalAreaName = matchedActivity?.areaName || viewer.areaName || '';

    const savedResponse = await insertSurveyResponseResilient({
      sessionCode: finalSessionCode,
      eventActivityId: matchedActivity ? matchedActivity.id : null,
      eventTitle: finalEventTitle,
      respondentName: respondentName || 'Pengunjung',
      respondentPhone,
      respondentCategory,
      submissionSource,
      submittedByUserId: viewer.id,
      submittedByName: viewer.fullName,
      submittedByRole: viewer.role,
      submittedByCategory: viewer.employeeCategory,
      areaId: finalAreaId,
      areaName: finalAreaName,
      locationContext: finalLocation,
      cleanAnswers,
      dateKey,
      submittedAt: nowIso,
      ApiError,
    });

    return {
      handled: true,
      data: {
        ok: true,
        response: savedResponse,
      } as T,
    };
  }

  // ===== C. EVENT MODULE DASHBOARD & ACTIVITIES =====
  if (pathname === '/api/event/dashboard' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (!canManageEventModule(viewer)) {
      throw new ApiError('Akses modul Tim Event terbatas untuk Tim Event dan atasan berwenang.', 403);
    }

    const todayKey = getJakartaDateKey();
    const monthKey =
      searchParams.get('monthKey') && /^\d{4}-\d{2}$/.test(String(searchParams.get('monthKey')))
        ? String(searchParams.get('monthKey'))
        : searchParams.get('month') && /^\d{4}-\d{2}$/.test(String(searchParams.get('month')))
        ? String(searchParams.get('month'))
        : todayKey.slice(0, 7);

    const viewerRank = getRoleRank(viewer.role);
    const isSuperAdminOrAdmin = viewerRank >= 6;
    const isSuperior = viewerRank >= 2;

    const [scope, actRes, questionnaire, respRes, monthlyTarget, annMetaMap, annDbRes, areasRes] =
      await Promise.all([
        getScopedSubordinateIds(viewer),
        loadAllEventActivities(),
        loadQuestionnaireConfig(),
        loadAllSurveyResponses(),
        loadEventMonthlyTarget(monthKey),
        loadAnnouncementApprovalMetaMap(),
        supabase
          .from('announcements')
          .select('*, users(full_name)')
          .order('created_at', { ascending: false }),
        supabase.from('areas').select('id, name').order('name'),
      ]);

    // Resolve viewer's accessible area IDs (supports single areaId + multi-area areaIds)
    const viewerAreaIdSet = new Set<number>();
    if (viewer.areaId) viewerAreaIdSet.add(Number(viewer.areaId));
    if (Array.isArray(viewer.areaIds)) {
      for (const aid of viewer.areaIds) {
        if (Number(aid) > 0) viewerAreaIdSet.add(Number(aid));
      }
    }

    // All subordinates under viewer's hierarchy & area scope
    const manageableSubordinates = scope.manageableSubordinates || [];
    const allSubordinateIdSet = new Set<number>(manageableSubordinates.map((s) => s.id));
    const activityOwnerIdSet = new Set<number>(actRes.activities.map((a) => a.userId));
    const surveySubmitterIdSet = new Set<number>(
      respRes.responses
        .map((r) => Number(r.submittedByUserId || 0))
        .filter((id) => id > 0)
    );

    // Event-relevant subordinates for filter & breakdown dropdowns:
    // include all Event-category users + any subordinate who has Event activities or assisted survey inputs (e.g. SPG)
    const baseUserPool = isSuperAdminOrAdmin ? scope.allUsers : manageableSubordinates;
    const eventSubordinates = baseUserPool.filter(
      (u) =>
        u.employeeCategory === 'Event' ||
        ((activityOwnerIdSet.has(u.id) || surveySubmitterIdSet.has(u.id)) &&
          (isSuperAdminOrAdmin || allSubordinateIdSet.has(u.id)))
    );

    const isEventStaff = viewer.employeeCategory === 'Event';
    const canCreateActivity = isEventStaff || isSuperAdminOrAdmin;
    const canManageQuestionnaire = isEventStaff || isSuperAdminOrAdmin;
    const canManageTarget = isEventStaff || isSuperior || isSuperAdminOrAdmin;
    const canSubmitAnnouncement = isEventStaff || isSuperAdminOrAdmin;

    // Filter params
    const subordinateFilter = searchParams.get('subordinateId') || searchParams.get('userId');
    const areaFilter = searchParams.get('areaId');
    const startDateFilter = searchParams.get('startDate');
    const endDateFilter = searchParams.get('endDate');
    const kindFilter = searchParams.get('activityKind');
    const scaleFilter = searchParams.get('eventScale');
    const statusFilter = searchParams.get('status');
    const submissionSourceFilter = searchParams.get('submissionSource');

    // Step 1: Scope activities strictly by hierarchy/team/area permissions:
    // - Rank 1 Event staff: only their own activities
    // - Direct superiors & upper levels (Leader/SPV, ASM, RSM, NSM): own + all downline subordinates + assigned areas
    // - Admin / Super Admin: all activities
    const scopedActivities = actRes.activities.filter((act) => {
      if (isSuperAdminOrAdmin) return true;
      if (viewerRank < 2) {
        return act.userId === viewer.id;
      }
      if (act.userId === viewer.id) return true;
      if (allSubordinateIdSet.has(act.userId)) return true;
      if (act.areaId && viewerAreaIdSet.has(Number(act.areaId))) return true;
      return false;
    });

    // Step 2: Apply explicit query filters on top of scoped activities
    let visibleActivities = [...scopedActivities];
    if (subordinateFilter && subordinateFilter !== 'ALL') {
      if (subordinateFilter === 'ME') {
        visibleActivities = visibleActivities.filter((a) => a.userId === viewer.id);
      } else {
        const subIdNum = Number(subordinateFilter);
        if (Number.isFinite(subIdNum)) {
          visibleActivities = visibleActivities.filter((a) => a.userId === subIdNum);
        }
      }
    }
    if (areaFilter && areaFilter !== 'ALL') {
      const areaIdNum = Number(areaFilter);
      if (Number.isFinite(areaIdNum)) {
        visibleActivities = visibleActivities.filter((a) => Number(a.areaId) === areaIdNum);
      }
    }
    if (startDateFilter) {
      visibleActivities = visibleActivities.filter((a) => a.dateKey >= startDateFilter);
    }
    if (endDateFilter) {
      visibleActivities = visibleActivities.filter((a) => a.dateKey <= endDateFilter);
    }
    if (kindFilter && kindFilter !== 'all') {
      visibleActivities = visibleActivities.filter((a) => a.activityKind === kindFilter);
    }
    if (scaleFilter && scaleFilter !== 'all') {
      visibleActivities = visibleActivities.filter((a) => a.eventScale === scaleFilter);
    }
    if (statusFilter && statusFilter !== 'all') {
      visibleActivities = visibleActivities.filter((a) => a.status === statusFilter);
    }

    const activityBySession = new Map<string, EventActivityRecord>();
    for (const a of actRes.activities) {
      activityBySession.set(a.sessionCode.toUpperCase(), a);
    }

    const responseCountBySession = new Map<string, number>();
    for (const r of respRes.responses) {
      const key = r.sessionCode.toUpperCase();
      responseCountBySession.set(key, (responseCountBySession.get(key) || 0) + 1);
    }

    const activities = visibleActivities.map((a) => ({
      ...a,
      surveyResponseCount: responseCountBySession.get(a.sessionCode.toUpperCase()) || 0,
    }));

    // Enrich and scope survey responses (QR self-fill + Event Team assisted + SPG assisted)
    const scopedActivitySessionCodes = new Set<string>(
      scopedActivities.map((a) => a.sessionCode.toUpperCase())
    );
    const visibleActivitySessionCodes = new Set<string>(
      activities.map((a) => a.sessionCode.toUpperCase())
    );
    const hasActivitySpecificFilter = Boolean(
      (kindFilter && kindFilter !== 'all') ||
        (scaleFilter && scaleFilter !== 'all') ||
        (statusFilter && statusFilter !== 'all')
    );

    const enrichedResponses = respRes.responses.map((r) => {
      const matchedAct = activityBySession.get(r.sessionCode.toUpperCase());
      const resolvedUserId = r.submittedByUserId ?? matchedAct?.userId ?? null;
      const resolvedUserName = r.submittedByName || matchedAct?.userName || '';
      const resolvedAreaId = r.areaId ?? matchedAct?.areaId ?? null;
      const resolvedAreaName = r.areaName || matchedAct?.areaName || '';
      return {
        ...r,
        submissionSource: r.submissionSource || ('visitor_qr' as SurveySubmissionSource),
        userId: resolvedUserId,
        userName: resolvedUserName,
        areaId: resolvedAreaId,
        areaName: resolvedAreaName,
        locationContext: r.locationContext || matchedAct?.location || '',
      };
    });

    // Step 1: Permission scope for survey responses
    const scopedResponses = enrichedResponses.filter((r) => {
      if (isSuperAdminOrAdmin) return true;
      const upperCode = r.sessionCode.toUpperCase();
      if (viewerRank < 2) {
        // Rank 1 Event staff: own activities, own assisted submissions, or GENERAL booth
        return (
          r.submittedByUserId === viewer.id ||
          scopedActivitySessionCodes.has(upperCode) ||
          upperCode === 'GENERAL'
        );
      }
      // Superiors (Leader/SPV, ASM, RSM, NSM):
      // - linked to any scoped activity
      // - assisted input by viewer or any subordinate in viewer's hierarchy (including SPG/Event)
      // - in viewer's assigned area(s)
      // - GENERAL session
      if (scopedActivitySessionCodes.has(upperCode)) return true;
      if (r.submittedByUserId === viewer.id) return true;
      if (r.submittedByUserId && allSubordinateIdSet.has(r.submittedByUserId)) return true;
      if (r.areaId && viewerAreaIdSet.has(Number(r.areaId))) return true;
      if (upperCode === 'GENERAL') return true;
      return false;
    });

    // Step 2: Apply explicit filters on top of scopedResponses
    const visibleResponses = scopedResponses.filter((r) => {
      if (startDateFilter && r.dateKey < startDateFilter) return false;
      if (endDateFilter && r.dateKey > endDateFilter) return false;
      if (submissionSourceFilter && submissionSourceFilter !== 'ALL') {
        if ((r.submissionSource || 'visitor_qr') !== submissionSourceFilter) return false;
      }
      if (subordinateFilter && subordinateFilter !== 'ALL') {
        if (subordinateFilter === 'ME') {
          const matchesMe =
            r.submittedByUserId === viewer.id ||
            r.userId === viewer.id ||
            visibleActivitySessionCodes.has(r.sessionCode.toUpperCase());
          if (!matchesMe) return false;
        } else {
          const subIdNum = Number(subordinateFilter);
          if (Number.isFinite(subIdNum)) {
            const matchesSub =
              r.submittedByUserId === subIdNum ||
              r.userId === subIdNum ||
              visibleActivitySessionCodes.has(r.sessionCode.toUpperCase());
            if (!matchesSub) return false;
          }
        }
      }
      if (areaFilter && areaFilter !== 'ALL') {
        const areaIdNum = Number(areaFilter);
        if (Number.isFinite(areaIdNum)) {
          if (Number(r.areaId) !== areaIdNum) return false;
        }
      }
      if (hasActivitySpecificFilter) {
        if (!visibleActivitySessionCodes.has(r.sessionCode.toUpperCase())) return false;
      }
      return true;
    });

    const announcements = (annDbRes.data || [])
      .map((row: any) => mapAnnouncementWithApproval(row, annMetaMap))
      .filter(
        (a) =>
          a.sourceType === 'event_team' ||
          Number(a.createdBy) === Number(viewer.id) ||
          isSuperAdminOrAdmin
      );

    // Scope area filter options to viewer's accessible areas (Super Admin/Admin sees all areas)
    const accessibleAreaIds = new Set<number>(viewerAreaIdSet);
    for (const s of eventSubordinates) {
      if (s.areaId) accessibleAreaIds.add(Number(s.areaId));
    }
    for (const a of scopedActivities) {
      if (a.areaId) accessibleAreaIds.add(Number(a.areaId));
    }
    for (const r of scopedResponses) {
      if (r.areaId) accessibleAreaIds.add(Number(r.areaId));
    }
    const allAreasMapped = (areasRes.data || []).map((a: any) => ({
      id: Number(a.id),
      name: String(a.name || ''),
    }));
    const areaOptions = isSuperAdminOrAdmin
      ? allAreasMapped
      : allAreasMapped.filter((a) => accessibleAreaIds.has(a.id));

    return {
      handled: true,
      data: {
        activities,
        questionnaire,
        responses: visibleResponses,
        monthlyTarget,
        announcements,
        monthKey,
        viewerScope: {
          isSuperior,
          isSuperAdmin: isSuperAdminOrAdmin,
          role: viewer.role,
          scopeDescription: scope.scopeDescription,
          viewerId: viewer.id,
          viewerName: viewer.fullName,
          canCreateActivity,
          canManageQuestionnaire,
          canManageTarget,
          canSubmitAnnouncement,
        },
        subordinateOptions: eventSubordinates.map((s) => ({
          id: s.id,
          fullName: s.fullName,
          employeeCategory: s.employeeCategory,
          role: s.role,
          areaId: s.areaId ?? null,
          areaName: s.areaName,
        })),
        areaOptions,
      } as T,
    };
  }

  if (pathname === '/api/event/activities' && method === 'POST') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewer.employeeCategory !== 'Event' && viewerRank < 6) {
      throw new ApiError(
        'Pembuatan laporan kegiatan Event hanya dapat dilakukan oleh Tim Event atau Admin/Super Admin.',
        403
      );
    }

    const activityKind: EventDailyActivityKind =
      bodyObj?.activityKind === 'prepare'
        ? 'prepare'
        : bodyObj?.activityKind === 'proposal'
        ? 'proposal'
        : 'event';

    const title = clampText(bodyObj?.title, 180);
    if (title.length < 2) {
      throw new ApiError('Judul kegiatan / nama event wajib diisi minimal 2 karakter.', 400);
    }

    const rawCat = clampText(bodyObj?.eventCategory, 80);
    const eventCategory: EventCategoryType | '' =
      activityKind === 'event'
        ? (EVENT_CATEGORY_OPTIONS as readonly string[]).includes(rawCat)
          ? (rawCat as EventCategoryType)
          : 'Icip-icip'
        : '';
    const customEventCategory =
      eventCategory === 'Lainnya' ? clampText(bodyObj?.customEventCategory, 100) : '';
    if (activityKind === 'event' && eventCategory === 'Lainnya' && customEventCategory.length < 2) {
      throw new ApiError('Mohon isi nama jenis acara kustom saat memilih "Lainnya".', 400);
    }

    const eventScale: EventScaleType =
      bodyObj?.eventScale === 'kecil'
        ? 'kecil'
        : bodyObj?.eventScale === 'besar'
        ? 'besar'
        : 'menengah';
    const status: EventActivityStatus =
      bodyObj?.status === 'completed'
        ? 'completed'
        : bodyObj?.status === 'ongoing'
        ? 'ongoing'
        : 'planned';

    const nowIso = new Date().toISOString();
    const dateKey =
      bodyObj?.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(String(bodyObj.dateKey))
        ? String(bodyObj.dateKey)
        : getJakartaDateKey(nowIso);
    const sessionCode = generateSessionCode(
      activityKind === 'event' ? 'EV' : activityKind === 'prepare' ? 'PR' : 'PP'
    );

    // Upload any new staged compressed photos via R2 / Supabase Storage
    const rawPhotos = Array.isArray(bodyObj?.photos) ? bodyObj.photos : [];
    const uploadedPhotos: EventActivityPhoto[] = [];
    for (const ph of rawPhotos.slice(0, 8)) {
      if (ph?.dataUrl && String(ph.dataUrl).startsWith('data:image/')) {
        const up = await uploadDataUrlWithPublicUrl(String(ph.dataUrl), 'event-photos');
        uploadedPhotos.push({
          photoFilename: up.dbFilename,
          photoUrl: up.publicUrl,
          capturedAt: ph.capturedAt || nowIso,
        });
      } else if (ph?.existingFilename && ph?.dataUrl) {
        uploadedPhotos.push({
          photoFilename: String(ph.existingFilename),
          photoUrl: String(ph.dataUrl),
          capturedAt: ph.capturedAt || nowIso,
        });
      }
    }

    const estimatedReach = Math.max(0, Math.round(Number(bodyObj?.estimatedReach || 0)));
    const actualParticipants = Math.max(0, Math.round(Number(bodyObj?.actualParticipants || 0)));
    const location = clampText(bodyObj?.location, 200);
    const summary = clampText(bodyObj?.summary, 1000);
    const obstacles = clampText(bodyObj?.obstacles, 800);
    const suggestions = clampText(bodyObj?.suggestions, 800);
    const notes = clampText(bodyObj?.notes, 800);
    const lat = bodyObj?.lat !== null && bodyObj?.lat !== undefined ? Number(bodyObj.lat) : null;
    const lng = bodyObj?.lng !== null && bodyObj?.lng !== undefined ? Number(bodyObj.lng) : null;
    const accuracy =
      bodyObj?.accuracy !== null && bodyObj?.accuracy !== undefined
        ? Number(bodyObj.accuracy)
        : null;

    let creatorUserId = viewer.id;
    let creatorUserName = viewer.fullName;
    let creatorAreaId = viewer.areaId ?? null;
    let creatorAreaName = viewer.areaName || '';
    let creatorSubAreaId = viewer.subAreaId ?? null;
    let creatorSubAreaName = viewer.subAreaName || '';

    if (bodyObj?.targetUserId && Number(bodyObj.targetUserId) !== viewer.id && getRoleRank(viewer.role) >= 2) {
      const scope = await getScopedSubordinateIds(viewer);
      const targetUser = scope.allUsers.find((u) => u.id === Number(bodyObj.targetUserId));
      if (
        targetUser &&
        (getRoleRank(viewer.role) >= 6 || scope.manageableSubordinates.some((s) => s.id === targetUser.id))
      ) {
        creatorUserId = targetUser.id;
        creatorUserName = targetUser.fullName;
        creatorAreaId = targetUser.areaId ?? null;
        creatorAreaName = targetUser.areaName || '';
      }
    }

    let created: EventActivityRecord | null = null;
    try {
      const { data, error } = await supabase
        .from('event_activities')
        .insert({
          session_code: sessionCode,
          user_id: creatorUserId,
          user_name: creatorUserName,
          area_id: creatorAreaId,
          area_name: creatorAreaName,
          sub_area_id: creatorSubAreaId,
          sub_area_name: creatorSubAreaName,
          date_key: dateKey,
          activity_kind: activityKind,
          event_category: eventCategory,
          custom_event_category: customEventCategory,
          title,
          location,
          event_scale: eventScale,
          estimated_reach: estimatedReach,
          status,
          actual_participants: actualParticipants,
          summary,
          obstacles,
          suggestions,
          notes,
          photos_json: uploadedPhotos,
          lat,
          lng,
          accuracy,
          created_at: nowIso,
          updated_at: nowIso,
        })
        .select()
        .single();
      if (!error && data) {
        created = normalizeEventActivityRow(data);
      } else if (error && !isMissingTableOrColumnError(error)) {
        throw new ApiError(error.message, 400);
      }
    } catch (err: any) {
      if (!isMissingTableOrColumnError(err)) throw err;
    }

    if (!created) {
      const existing = await readAppSettingJson<EventActivityRecord[]>(
        EVENT_ACTIVITIES_FALLBACK_KEY,
        []
      );
      const nextId = existing.reduce((mx, r) => Math.max(mx, Number(r.id || 0)), 0) + 1;
      created = {
        id: nextId,
        sessionCode,
        userId: creatorUserId,
        userName: creatorUserName,
        areaId: creatorAreaId,
        areaName: creatorAreaName,
        subAreaId: creatorSubAreaId,
        subAreaName: creatorSubAreaName,
        dateKey,
        activityKind,
        eventCategory,
        customEventCategory,
        title,
        location,
        eventScale,
        estimatedReach,
        status,
        actualParticipants,
        summary,
        obstacles,
        suggestions,
        notes,
        photos: uploadedPhotos,
        lat,
        lng,
        accuracy,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await writeAppSettingJson(EVENT_ACTIVITIES_FALLBACK_KEY, [created, ...existing].slice(0, 600));
    }

    return {
      handled: true,
      data: { ok: true, activity: created } as T,
    };
  }

  const eventActMatch = pathname.match(/^\/api\/event\/activities\/(\d+)$/);
  if (eventActMatch && method === 'PUT') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (!canManageEventModule(viewer)) throw new ApiError('Akses ditolak.', 403);
    const actId = Number(eventActMatch[1]);

    const { activities, usingFallback } = await loadAllEventActivities();
    const existing = activities.find((a) => a.id === actId);
    if (!existing) throw new ApiError('Data kegiatan event tidak ditemukan.', 404);
    const viewerRank = getRoleRank(viewer.role);
    const isOwner = existing.userId === viewer.id;
    const isSuperAdminOrAdmin = viewerRank >= 6;

    if (!isOwner && !isSuperAdminOrAdmin) {
      throw new ApiError('Anda tidak memiliki izin mengubah kegiatan ini.', 403);
    }

    const nowIso = new Date().toISOString();
    const nextKind: EventDailyActivityKind =
      bodyObj?.activityKind === 'prepare'
        ? 'prepare'
        : bodyObj?.activityKind === 'proposal'
        ? 'proposal'
        : bodyObj?.activityKind === 'event'
        ? 'event'
        : existing.activityKind;

    const rawCat = bodyObj?.eventCategory !== undefined ? clampText(bodyObj.eventCategory, 80) : existing.eventCategory;
    const nextCategory: EventCategoryType | '' =
      nextKind === 'event'
        ? (EVENT_CATEGORY_OPTIONS as readonly string[]).includes(rawCat)
          ? (rawCat as EventCategoryType)
          : 'Icip-icip'
        : '';
    const nextCustomCat =
      nextCategory === 'Lainnya'
        ? clampText(
            bodyObj?.customEventCategory !== undefined
              ? bodyObj.customEventCategory
              : existing.customEventCategory,
            100
          )
        : '';

    let nextPhotos = existing.photos;
    if (Array.isArray(bodyObj?.photos)) {
      const keptExistingFilenames = new Set<string>();
      const builtPhotos: EventActivityPhoto[] = [];
      for (const ph of bodyObj.photos.slice(0, 8)) {
        if (ph?.dataUrl && String(ph.dataUrl).startsWith('data:image/')) {
          const up = await uploadDataUrlWithPublicUrl(String(ph.dataUrl), 'event-photos');
          builtPhotos.push({
            photoFilename: up.dbFilename,
            photoUrl: up.publicUrl,
            capturedAt: ph.capturedAt || nowIso,
          });
        } else if (ph?.existingFilename || ph?.photoFilename) {
          const fn = String(ph.existingFilename || ph.photoFilename);
          keptExistingFilenames.add(fn);
          builtPhotos.push({
            photoFilename: fn,
            photoUrl: String(ph.photoUrl || ph.dataUrl || resolveStorageUrl(fn)),
            capturedAt: ph.capturedAt || nowIso,
          });
        }
      }
      const removedFilenames = existing.photos
        .map((p) => p.photoFilename)
        .filter((fn) => fn && !keptExistingFilenames.has(fn));
      if (removedFilenames.length > 0) {
        const supabase = getSupabaseClient();
        await deletePhotoObjectsFromStorage(supabase, removedFilenames).catch(() => undefined);
      }
      nextPhotos = builtPhotos;
    }

    const updated: EventActivityRecord = {
      ...existing,
      dateKey:
        bodyObj?.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(String(bodyObj.dateKey))
          ? String(bodyObj.dateKey)
          : existing.dateKey,
      activityKind: nextKind,
      eventCategory: nextCategory,
      customEventCategory: nextCustomCat,
      title: bodyObj?.title !== undefined ? clampText(bodyObj.title, 180) || existing.title : existing.title,
      location: bodyObj?.location !== undefined ? clampText(bodyObj.location, 200) : existing.location,
      eventScale:
        bodyObj?.eventScale === 'kecil' || bodyObj?.eventScale === 'menengah' || bodyObj?.eventScale === 'besar'
          ? bodyObj.eventScale
          : existing.eventScale,
      estimatedReach:
        bodyObj?.estimatedReach !== undefined
          ? Math.max(0, Math.round(Number(bodyObj.estimatedReach || 0)))
          : existing.estimatedReach,
      status:
        bodyObj?.status === 'planned' || bodyObj?.status === 'ongoing' || bodyObj?.status === 'completed'
          ? bodyObj.status
          : existing.status,
      actualParticipants:
        bodyObj?.actualParticipants !== undefined
          ? Math.max(0, Math.round(Number(bodyObj.actualParticipants || 0)))
          : existing.actualParticipants,
      summary: bodyObj?.summary !== undefined ? clampText(bodyObj.summary, 1000) : existing.summary,
      obstacles: bodyObj?.obstacles !== undefined ? clampText(bodyObj.obstacles, 800) : existing.obstacles,
      suggestions:
        bodyObj?.suggestions !== undefined ? clampText(bodyObj.suggestions, 800) : existing.suggestions,
      notes: bodyObj?.notes !== undefined ? clampText(bodyObj.notes, 800) : existing.notes,
      photos: nextPhotos,
      updatedAt: nowIso,
    };

    if (usingFallback) {
      const nextList = activities.map((a) => (a.id === actId ? updated : a));
      await writeAppSettingJson(EVENT_ACTIVITIES_FALLBACK_KEY, nextList);
    } else {
      const { error } = await supabase
        .from('event_activities')
        .update({
          date_key: updated.dateKey,
          activity_kind: updated.activityKind,
          event_category: updated.eventCategory,
          custom_event_category: updated.customEventCategory,
          title: updated.title,
          location: updated.location,
          event_scale: updated.eventScale,
          estimated_reach: updated.estimatedReach,
          status: updated.status,
          actual_participants: updated.actualParticipants,
          summary: updated.summary,
          obstacles: updated.obstacles,
          suggestions: updated.suggestions,
          notes: updated.notes,
          photos_json: updated.photos,
          updated_at: nowIso,
        })
        .eq('id', actId);
      if (error) throw new ApiError(error.message, 400);
    }

    return { handled: true, data: { ok: true, activity: updated } as T };
  }

  if (eventActMatch && method === 'DELETE') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (!canManageEventModule(viewer)) throw new ApiError('Akses ditolak.', 403);
    const actId = Number(eventActMatch[1]);
    const mode = searchParams.get('mode') === 'photo' ? 'photo' : 'data';

    const { activities, usingFallback } = await loadAllEventActivities();
    const existing = activities.find((a) => a.id === actId);
    if (!existing) throw new ApiError('Data kegiatan event tidak ditemukan.', 404);
    const viewerRank = getRoleRank(viewer.role);
    const isOwner = existing.userId === viewer.id;
    const isSuperAdminOrAdmin = viewerRank >= 6;

    if (!isOwner && !isSuperAdminOrAdmin) {
      throw new ApiError('Anda tidak memiliki izin menghapus data kegiatan event ini.', 403);
    }

    const supabase = getSupabaseClient();
    const photoKeys = existing.photos.map((p) => p.photoFilename).filter(Boolean);
    if (photoKeys.length > 0) {
      await deletePhotoObjectsFromStorage(supabase, photoKeys).catch(() => undefined);
    }

    if (mode === 'photo') {
      const updated = { ...existing, photos: [], updatedAt: new Date().toISOString() };
      if (usingFallback) {
        await writeAppSettingJson(
          EVENT_ACTIVITIES_FALLBACK_KEY,
          activities.map((a) => (a.id === actId ? updated : a))
        );
      } else {
        const { error } = await supabase
          .from('event_activities')
          .update({ photos_json: [], updated_at: updated.updatedAt })
          .eq('id', actId);
        if (error) throw new ApiError(error.message, 400);
      }
      return { handled: true, data: { ok: true, mode: 'photo' } as T };
    }

    if (usingFallback) {
      await writeAppSettingJson(
        EVENT_ACTIVITIES_FALLBACK_KEY,
        activities.filter((a) => a.id !== actId)
      );
    } else {
      const { error } = await supabase.from('event_activities').delete().eq('id', actId);
      if (error) throw new ApiError(error.message, 400);
    }
    return { handled: true, data: { ok: true, mode: 'data' } as T };
  }

  // ===== D. EVENT QUESTIONNAIRE TEMPLATE =====
  if (pathname === '/api/event/questionnaire' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const questionnaire = await loadQuestionnaireConfig();
    return { handled: true, data: { questionnaire } as T };
  }

  if (pathname === '/api/event/questionnaire' && (method === 'PUT' || method === 'POST')) {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (viewer.employeeCategory !== 'Event' && getRoleRank(viewer.role) < 6) {
      throw new ApiError(
        'Pengelolaan template kuesioner hanya dapat dilakukan oleh Tim Event atau Admin/Super Admin.',
        403
      );
    }

    const nextConfig = bodyObj?.resetDefault
      ? { ...buildDefaultQuestionnaire(), updatedByName: viewer.fullName }
      : sanitizeQuestionnaireConfig(bodyObj, viewer.fullName);

    await writeAppSettingJson(EVENT_QUESTIONNAIRE_KEY, nextConfig);
    return { handled: true, data: { ok: true, questionnaire: nextConfig } as T };
  }

  // ===== E. EVENT MONTHLY TARGET =====
  if (pathname === '/api/event/monthly-target' && (method === 'PUT' || method === 'POST')) {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (!canManageEventModule(viewer)) throw new ApiError('Akses ditolak.', 403);

    const monthKey =
      bodyObj?.monthKey && /^\d{4}-\d{2}$/.test(String(bodyObj.monthKey))
        ? String(bodyObj.monthKey)
        : getJakartaDateKey().slice(0, 7);

    const targetSmallCount = Math.max(0, Math.round(Number(bodyObj?.targetSmallCount || 0)));
    const targetMediumCount = Math.max(0, Math.round(Number(bodyObj?.targetMediumCount || 0)));
    const targetLargeCount = Math.max(0, Math.round(Number(bodyObj?.targetLargeCount || 0)));
    const rawTotal = Math.max(0, Math.round(Number(bodyObj?.targetTotalEvents || 0)));
    const targetTotalEvents =
      rawTotal > 0 ? rawTotal : targetSmallCount + targetMediumCount + targetLargeCount;

    const saved = await saveEventMonthlyTarget({
      monthKey,
      targetTotalEvents,
      targetSmallCount,
      targetMediumCount,
      targetLargeCount,
      notes: clampText(bodyObj?.notes, 500),
      updatedByName: viewer.fullName,
      updatedAt: new Date().toISOString(),
    });

    return { handled: true, data: { ok: true, monthlyTarget: saved } as T };
  }

  // ===== F. EVENT TEAM ANNOUNCEMENT SUBMISSION & SUPER ADMIN APPROVAL =====
  if (pathname === '/api/event/announcements' && method === 'POST') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (viewer.employeeCategory !== 'Event' && getRoleRank(viewer.role) < 6) {
      throw new ApiError(
        'Pengajuan pengumuman Tim Event hanya dapat dilakukan oleh Tim Event atau Admin/Super Admin.',
        403
      );
    }

    const title = clampText(bodyObj?.title, 180);
    const content = clampText(bodyObj?.content, 1500);
    if (title.length < 3 || content.length < 5) {
      throw new ApiError('Judul (min. 3 karakter) dan isi pengumuman (min. 5 karakter) wajib diisi.', 400);
    }
    const rawPriority = String(bodyObj?.priority || '').trim().toLowerCase();
    const priority: AnnouncementPriority =
      rawPriority === 'mendesak' || rawPriority === 'urgent'
        ? 'Mendesak'
        : rawPriority === 'penting' || rawPriority === 'important'
        ? 'Penting'
        : 'Normal';
    const rawFrom = bodyObj?.activeFrom ?? bodyObj?.startDate;
    const rawUntil = bodyObj?.activeUntil ?? bodyObj?.endDate;
    const activeFrom =
      rawFrom && /^\d{4}-\d{2}-\d{2}$/.test(String(rawFrom))
        ? String(rawFrom)
        : '';
    const activeUntil =
      rawUntil && /^\d{4}-\d{2}-\d{2}$/.test(String(rawUntil))
        ? String(rawUntil)
        : '';
    if (activeFrom && activeUntil && activeUntil < activeFrom) {
      throw new ApiError('Tanggal akhir aktif tidak boleh lebih awal dari tanggal mulai.', 400);
    }

    // Security rule: Event team submissions ALWAYS start as pending & inactive until Super Admin approves
    const insertBase = {
      title,
      content,
      priority,
      is_pinned: false,
      is_active: false,
      created_by: viewer.id,
    };

    let insertedRow: any = null;
    const extendedInsert = {
      ...insertBase,
      source_type: 'event_team',
      approval_status: 'pending',
      approval_note: '',
      active_from: activeFrom,
      active_until: activeUntil,
    };
    const res1 = await supabase.from('announcements').insert(extendedInsert).select().single();
    if (!res1.error && res1.data) {
      insertedRow = res1.data;
    } else if (res1.error && isMissingTableOrColumnError(res1.error)) {
      const res2 = await supabase.from('announcements').insert(insertBase).select().single();
      if (res2.error) throw new ApiError(res2.error.message, 400);
      insertedRow = res2.data;
    } else if (res1.error) {
      throw new ApiError(res1.error.message, 400);
    }

    await saveAnnouncementApprovalMeta(Number(insertedRow.id), {
      sourceType: 'event_team',
      approvalStatus: 'pending',
      approvalNote: '',
      approvedBy: null,
      approvedByName: '',
      approvedAt: null,
      activeFrom,
      activeUntil,
      createdBy: viewer.id,
    });

    const metaMap = await loadAnnouncementApprovalMetaMap();
    return {
      handled: true,
      data: {
        ok: true,
        announcement: mapAnnouncementWithApproval(
          { ...insertedRow, users: { full_name: viewer.fullName } },
          metaMap
        ),
      } as T,
    };
  }

  const annApprovalMatch = pathname.match(/^\/api\/admin\/announcements\/(\d+)\/approval$/);
  if (annApprovalMatch && (method === 'POST' || method === 'PUT')) {
    const viewer = await verifySessionUser(authToken);
    if (!viewer || viewer.role !== 'Super Admin') {
      throw new ApiError('Hanya Super Admin yang berwenang menyetujui atau menolak pengumuman Tim Event.', 403);
    }
    const annId = Number(annApprovalMatch[1]);
    const decision = bodyObj?.decision;
    if (decision !== 'approved' && decision !== 'rejected') {
      throw new ApiError('Keputusan harus "approved" atau "rejected".', 400);
    }
    const note = clampText(bodyObj?.approvalNote, 500);
    if (decision === 'rejected' && note.length < 3) {
      throw new ApiError('Alasan penolakan wajib diisi minimal 3 karakter.', 400);
    }

    const { data: existing, error: findErr } = await supabase
      .from('announcements')
      .select('*, users(full_name)')
      .eq('id', annId)
      .single();
    if (findErr || !existing) throw new ApiError('Pengumuman tidak ditemukan.', 404);

    const nowIso = new Date().toISOString();
    const nextIsActive = decision === 'approved';
    const metaMap = await loadAnnouncementApprovalMetaMap();
    const prevMeta = metaMap[String(annId)];

    const extendedUpdate = {
      is_active: nextIsActive,
      approval_status: decision,
      approval_note: note,
      approved_by: viewer.id,
      approved_by_name: viewer.fullName,
      approved_at: nowIso,
      updated_at: nowIso,
    };
    const upd1 = await supabase
      .from('announcements')
      .update(extendedUpdate)
      .eq('id', annId)
      .select('*, users(full_name)')
      .single();
    let updatedRow = upd1.data;
    if (upd1.error && isMissingTableOrColumnError(upd1.error)) {
      const upd2 = await supabase
        .from('announcements')
        .update({ is_active: nextIsActive, updated_at: nowIso })
        .eq('id', annId)
        .select('*, users(full_name)')
        .single();
      if (upd2.error) throw new ApiError(upd2.error.message, 400);
      updatedRow = upd2.data;
    } else if (upd1.error) {
      throw new ApiError(upd1.error.message, 400);
    }

    await saveAnnouncementApprovalMeta(annId, {
      sourceType: prevMeta?.sourceType || (existing.source_type === 'event_team' ? 'event_team' : 'super_admin'),
      approvalStatus: decision,
      approvalNote: note,
      approvedBy: viewer.id,
      approvedByName: viewer.fullName,
      approvedAt: nowIso,
      activeFrom: prevMeta?.activeFrom || existing.active_from || '',
      activeUntil: prevMeta?.activeUntil || existing.active_until || '',
      createdBy: prevMeta?.createdBy ?? existing.created_by ?? null,
    });

    const refreshedMeta = await loadAnnouncementApprovalMetaMap();
    return {
      handled: true,
      data: {
        ok: true,
        announcement: mapAnnouncementWithApproval(updatedRow, refreshedMeta),
      } as T,
    };
  }

  // ===== F. LEADER SPG DAILY REPORTS & ASM REVIEW =====
  if (pathname === '/api/leader-spg/workspace' && method === 'GET') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const viewerRank = getRoleRank(viewer.role);
    if (viewerRank < 2) {
      throw new ApiError('Akses ditolak. Fitur ini khusus Leader SPG, Leader/SPV, atau Manajemen.', 403);
    }

    const todayKey = getJakartaDateKey();
    const rawDateKey = String(searchParams.get('dateKey') || '').trim();
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDateKey) ? rawDateKey : todayKey;
    const startDate = String(searchParams.get('startDate') || '').trim();
    const endDate = String(searchParams.get('endDate') || '').trim();
    const allTime = searchParams.get('allTime') === '1' || searchParams.get('allTime') === 'true';

    const isSpgOrSmdMember = (u: { role?: string; employeeCategory?: string }): boolean => {
      const roleL = String(u.role || '').trim().toLowerCase();
      const catL = String(u.employeeCategory || '').trim().toLowerCase();
      return (
        catL === 'spg/spb' ||
        catL === 'spg' ||
        catL === 'spb' ||
        catL === 'smd' ||
        catL.startsWith('spg') ||
        catL.startsWith('spb') ||
        roleL === 'spg' ||
        roleL === 'spb' ||
        roleL === 'spg/spb' ||
        roleL === 'smd'
      );
    };

    const scope = await getScopedSubordinateIds(viewer);
    const isSuperAdmin = viewer.role === 'Super Admin';
    const spgLeaderIds = new Set<number>(
      scope.manageableSubordinates
        .filter((u) => String(u.role || '').trim() === 'Leader SPG')
        .map((u) => Number(u.id))
    );
    const rawSubordinates = scope.manageableSubordinates.filter((u) => {
      if (Number(u.id) === Number(viewer.id)) return false;
      if (u.isActive === false) return false;
      const isDirectChild = Number(u.leaderId || 0) === Number(viewer.id);
      const isUnderSpgLeader = Boolean(u.leaderId && spgLeaderIds.has(Number(u.leaderId)));
      const spgCategoryMatch = isSpgOrSmdMember(u);
      if (viewer.role === 'Leader SPG') {
        return spgCategoryMatch || isDirectChild || isUnderSpgLeader;
      }
      return spgCategoryMatch || isDirectChild || isUnderSpgLeader;
    });

    const viewerAreaIds = Array.isArray(scope.viewerAreaIds)
      ? scope.viewerAreaIds
      : viewer.areaId
      ? [Number(viewer.areaId)]
      : [];
    const directLeaderMatchCount = scope.allUsers.filter(
      (u) => Number(u.leaderId || 0) === Number(viewer.id) && Number(u.id) !== Number(viewer.id)
    ).length;
    const areaMatchCount = scope.allUsers.filter((u) => {
      if (Number(u.id) === Number(viewer.id)) return false;
      const uAreas = Array.isArray(u.areaIds) ? u.areaIds : u.areaId ? [Number(u.areaId)] : [];
      return viewerAreaIds.some((aid) => uAreas.includes(aid));
    }).length;

    let diagnosticHint = '';
    if (rawSubordinates.length === 0) {
      if (scope.allUsers.length === 0) {
        diagnosticHint =
          'Daftar akun pengguna dari server kosong atau belum termuat. Periksa koneksi / izin baca tabel pengguna.';
      } else if (directLeaderMatchCount === 0 && areaMatchCount === 0) {
        diagnosticHint =
          'Belum ada akun SPG/SPB atau SMD yang ditautkan ke "Atasan Langsung" akun Leader SPG ini maupun pada area kerja yang sama.';
      } else if (scope.manageableSubordinates.length > 0) {
        diagnosticHint =
          'Ada bawahan di cakupan Anda, namun kategorinya bukan SPG/SPB atau SMD (atau akun sedang nonaktif).';
      } else {
        diagnosticHint =
          'Pastikan akun SPG/SPB memiliki kolom "Atasan Langsung" mengarah ke akun Leader SPG ini pada menu Kelola Karyawan.';
      }
    }

    const subIds = rawSubordinates.map((s) => s.id);
    const queryIds = Array.from(new Set([viewer.id, ...subIds]));

    const [attRes, absRes, targetsRes, allReportsRes] = await Promise.all([
      subIds.length > 0
        ? supabase
            .from('attendance_visits')
            .select('id, user_id, record_type, client_name, captured_at, date_key')
            .in('user_id', subIds)
            .eq('date_key', dateKey)
            .order('captured_at', { ascending: false })
        : Promise.resolve({ data: [] as any[], error: null }),
      subIds.length > 0
        ? supabase
            .from('absence_reports')
            .select('id, user_id, absence_type, start_date, end_date, date_key')
            .in('user_id', subIds)
            .or(`date_key.eq.${dateKey},and(start_date.lte.${dateKey},end_date.gte.${dateKey})`)
        : Promise.resolve({ data: [] as any[], error: null }),
      queryIds.length > 0
        ? supabase
            .from('employee_targets')
            .select('user_id, period, target_amount, target_qty')
            .in('user_id', queryIds)
            .order('id', { ascending: false })
        : Promise.resolve({ data: [] as any[], error: null }),
      loadAllLeaderSpgDailyReports(),
    ]);

    const checkInByUser = new Map<number, { capturedAt: string; storeName: string }>();
    for (const row of attRes.data || []) {
      const uid = Number(row.user_id);
      if (row.record_type === 'check_in' && !checkInByUser.has(uid)) {
        checkInByUser.set(uid, {
          capturedAt: String(row.captured_at || ''),
          storeName: String(row.client_name || '').trim() || 'Absen Masuk Lapangan',
        });
      }
    }

    const absenceByUser = new Map<number, SpgDailyAttendanceState>();
    for (const row of absRes.data || []) {
      const uid = Number(row.user_id);
      const t = String(row.absence_type || '');
      if (t === 'Sakit' || t === 'Izin' || t === 'Libur' || t === 'Cuti') {
        if (!absenceByUser.has(uid)) absenceByUser.set(uid, t);
      }
    }

    const targetByUser = new Map<number, { amount: number; qty: number; period: string }>();
    for (const t of targetsRes.data || []) {
      const uid = Number(t.user_id);
      if (!targetByUser.has(uid)) {
        targetByUser.set(uid, {
          amount: Math.max(0, Number(t.target_amount || 0)),
          qty: Math.max(0, Number(t.target_qty || 0)),
          period: String(t.period || 'bulanan'),
        });
      }
    }

    const attendanceCounts = {
      hadir: 0,
      izin: 0,
      sakit: 0,
      libur: 0,
      cuti: 0,
      belumAbsen: 0,
    };

    const subordinates: LeaderSpgSubordinateInfo[] = rawSubordinates
      .map((s) => {
        const ci = checkInByUser.get(s.id);
        const abs = absenceByUser.get(s.id);
        const status: SpgDailyAttendanceState = ci
          ? 'Hadir'
          : abs
          ? abs
          : 'Belum Absen';
        if (status === 'Hadir') attendanceCounts.hadir += 1;
        else if (status === 'Izin') attendanceCounts.izin += 1;
        else if (status === 'Sakit') attendanceCounts.sakit += 1;
        else if (status === 'Libur') attendanceCounts.libur += 1;
        else if (status === 'Cuti') attendanceCounts.cuti += 1;
        else attendanceCounts.belumAbsen += 1;

        const tgt = targetByUser.get(s.id);
        return {
          id: s.id,
          fullName: s.fullName,
          phone: s.phone,
          role: s.role,
          employeeCategory: s.employeeCategory,
          areaId: s.areaId,
          areaName: s.areaName,
          leaderId: s.leaderId,
          attendanceStatus: status,
          checkInTime: ci?.capturedAt || null,
          checkInStoreName: ci?.storeName || null,
          activeTargetAmount: tgt?.amount || 0,
          activeTargetQty: tgt?.qty || 0,
          activeTargetPeriod: tgt?.period || 'bulanan',
        };
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName));

    const allowedReportUserIds = new Set<number>([
      viewer.id,
      ...scope.manageableSubordinates.map((u) => u.id),
    ]);

    const filteredReports = allReportsRes.rows.filter((r) => {
      if (!isSuperAdmin && !allowedReportUserIds.has(r.userId)) return false;
      if (!allTime) {
        if (startDate && r.dateKey < startDate) return false;
        if (endDate && r.dateKey > endDate) return false;
      }
      return true;
    });

    const myTgt = targetByUser.get(viewer.id);
    return {
      handled: true,
      data: {
        dateKey,
        leaderSalesTargetAmount: myTgt?.amount || 0,
        leaderSalesTargetPeriod: myTgt?.period || 'harian',
        subordinates,
        attendanceCounts,
        reports: filteredReports,
        canSubmit: viewerRank >= 2,
        canAsmReview: viewerRank >= 3,
        scopeDescription: scope.scopeDescription,
        diagnostics: {
          viewerId: Number(viewer.id),
          viewerName: String(viewer.fullName || ''),
          viewerRole: String(viewer.role || ''),
          viewerAreaIds,
          totalUsersCount: scope.allUsers.length,
          scopedUsersCount: scope.manageableSubordinates.length,
          directLeaderMatchCount,
          areaMatchCount,
          hint: diagnosticHint,
        },
      } as T,
    };
  }

  if (pathname === '/api/leader-spg/daily-reports' && method === 'POST') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (getRoleRank(viewer.role) < 2) {
      throw new ApiError('Hanya Leader SPG atau atasan berwenang yang dapat membuat laporan ini.', 403);
    }

    const scope = await getScopedSubordinateIds(viewer);
    const allowedSubMap = new Map(scope.manageableSubordinates.map((s) => [s.id, s]));

    const sanitized = sanitizeLeaderSpgReportPayload(
      bodyObj,
      viewer,
      allowedSubMap,
      getJakartaDateKey()
    );

    if (
      sanitized.callPlanTargetCount === 0 &&
      sanitized.callPlanRealizedCount === 0 &&
      sanitized.storeChecks.length === 0 &&
      sanitized.placements.length === 0 &&
      sanitized.evaluations.length === 0 &&
      !sanitized.coachingNotes
    ) {
      throw new ApiError(
        'Isi minimal Call Plan, Penempatan SPG, Cek Kondisi Toko, Penilaian, atau Catatan Coaching sebelum menyimpan.',
        400
      );
    }

    const uploadedPhotos = await uploadLeaderSpgPhotos(
      Array.isArray(bodyObj?.photos) ? bodyObj.photos : []
    );

    const nowIso = new Date().toISOString();
    let savedReport: LeaderSpgDailyReport | null = null;

    try {
      const insertRow = {
        user_id: viewer.id,
        user_name: viewer.fullName,
        user_role: viewer.role,
        area_id: viewer.areaId ?? null,
        area_name: viewer.areaName || '',
        date_key: sanitized.dateKey,
        reported_at: bodyObj?.reportedAt || nowIso,
        updated_at: nowIso,
        call_plan_target_count: sanitized.callPlanTargetCount,
        call_plan_realized_count: sanitized.callPlanRealizedCount,
        call_plan_stores_json: sanitized.callPlanStores,
        call_plan_notes: sanitized.callPlanNotes,
        sales_target_amount: sanitized.salesTargetAmount,
        sales_realized_amount: sanitized.salesRealizedAmount,
        sales_target_period_label: sanitized.salesTargetPeriodLabel,
        coaching_subordinate_ids_json: sanitized.coachingSubordinateIds,
        coaching_subordinate_names_json: sanitized.coachingSubordinateNames,
        coaching_notes: sanitized.coachingNotes,
        spg_attendance_snapshot_json: sanitized.spgAttendanceSnapshot,
        placements_json: sanitized.placements,
        subordinate_targets_json: sanitized.subordinateTargets,
        evaluations_json: sanitized.evaluations,
        competitor_info_json: sanitized.competitorInfo,
        event_summary_json: sanitized.eventSummary,
        store_checks_json: sanitized.storeChecks,
        photos_json: uploadedPhotos,
        follow_up_action_plan: sanitized.followUpActionPlan,
        follow_up_priority: sanitized.followUpPriority,
        asm_review_status: 'pending_review',
        asm_review_note: '',
        asm_reviewed_by: null,
        asm_reviewed_by_name: '',
        asm_reviewed_at: null,
        lat: sanitized.lat,
        lng: sanitized.lng,
        accuracy: sanitized.accuracy,
      };
      const { data, error } = await supabase
        .from('leader_spg_daily_reports')
        .insert(insertRow)
        .select()
        .single();
      if (error) {
        if (!isMissingTableOrColumnError(error)) {
          throw new ApiError(error.message, 400);
        }
      } else if (data) {
        savedReport = mapLeaderSpgDailyReportRow(data);
      }
    } catch (err: any) {
      if (!isMissingTableOrColumnError(err)) throw err;
    }

    if (!savedReport) {
      const existing = await readAppSettingJson<LeaderSpgDailyReport[]>(
        LEADER_SPG_REPORTS_FALLBACK_KEY,
        []
      );
      const nextId = existing.reduce((mx, r) => Math.max(mx, Number(r.id || 0)), 0) + 1;
      savedReport = {
        id: nextId,
        userId: viewer.id,
        userName: viewer.fullName,
        userRole: viewer.role,
        areaId: viewer.areaId ?? null,
        areaName: viewer.areaName || '',
        dateKey: sanitized.dateKey,
        reportedAt: String(bodyObj?.reportedAt || nowIso),
        updatedAt: nowIso,
        callPlanTargetCount: sanitized.callPlanTargetCount,
        callPlanRealizedCount: sanitized.callPlanRealizedCount,
        callPlanStores: sanitized.callPlanStores,
        callPlanNotes: sanitized.callPlanNotes,
        salesTargetAmount: sanitized.salesTargetAmount,
        salesRealizedAmount: sanitized.salesRealizedAmount,
        salesTargetPeriodLabel: sanitized.salesTargetPeriodLabel,
        coachingSubordinateIds: sanitized.coachingSubordinateIds,
        coachingSubordinateNames: sanitized.coachingSubordinateNames,
        coachingNotes: sanitized.coachingNotes,
        spgAttendanceSnapshot: sanitized.spgAttendanceSnapshot,
        placements: sanitized.placements,
        subordinateTargets: sanitized.subordinateTargets,
        evaluations: sanitized.evaluations,
        competitorInfo: sanitized.competitorInfo,
        eventSummary: sanitized.eventSummary,
        storeChecks: sanitized.storeChecks,
        photos: uploadedPhotos,
        followUpActionPlan: sanitized.followUpActionPlan,
        followUpPriority: sanitized.followUpPriority,
        asmReviewStatus: 'pending_review',
        asmReviewNote: '',
        asmReviewedBy: null,
        asmReviewedByName: '',
        asmReviewedAt: null,
        lat: sanitized.lat,
        lng: sanitized.lng,
        accuracy: sanitized.accuracy,
      };
      await writeAppSettingJson(
        LEADER_SPG_REPORTS_FALLBACK_KEY,
        [savedReport, ...existing].slice(0, 1000)
      );
    }

    return {
      handled: true,
      data: {
        ok: true,
        report: savedReport,
      } as T,
    };
  }

  const leaderSpgUpdateMatch = pathname.match(/^\/api\/leader-spg\/daily-reports\/(\d+)$/);
  if (leaderSpgUpdateMatch && method === 'PUT') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const reportId = Number(leaderSpgUpdateMatch[1]);
    const { rows, usingFallback } = await loadAllLeaderSpgDailyReports();
    const existing = rows.find((r) => r.id === reportId);
    if (!existing) throw new ApiError('Laporan Harian Leader SPG tidak ditemukan.', 404);

    if (viewer.role !== 'Super Admin' && existing.userId !== viewer.id) {
      throw new ApiError('Anda hanya dapat mengubah laporan milik Anda sendiri.', 403);
    }
    if (viewer.role !== 'Super Admin' && existing.asmReviewStatus === 'approved') {
      throw new ApiError('Laporan yang sudah disetujui ASM tidak dapat diubah.', 400);
    }

    const scope = await getScopedSubordinateIds(viewer);
    const allowedSubMap = new Map(scope.manageableSubordinates.map((s) => [s.id, s]));
    const sanitized = sanitizeLeaderSpgReportPayload(
      bodyObj,
      viewer,
      allowedSubMap,
      existing.dateKey
    );

    const nextPhotos = await uploadLeaderSpgPhotos(
      Array.isArray(bodyObj?.photos) ? bodyObj.photos : existing.photos
    );
    const keptFilenames = new Set(nextPhotos.map((p) => p.photoFilename));
    const removedPaths = existing.photos
      .filter((p) => !keptFilenames.has(p.photoFilename))
      .flatMap((p) => [p.photoFilename, p.photoUrl]);
    if (removedPaths.length > 0) {
      await deletePhotoObjectsFromStorage(supabase, removedPaths);
    }

    const nowIso = new Date().toISOString();
    const nextStatus: LeaderSpgAsmReviewStatus =
      existing.asmReviewStatus === 'revision_needed' ? 'pending_review' : existing.asmReviewStatus;

    let updatedReport: LeaderSpgDailyReport | null = null;
    if (usingFallback) {
      updatedReport = {
        ...existing,
        ...sanitized,
        photos: nextPhotos,
        asmReviewStatus: nextStatus,
        updatedAt: nowIso,
      };
      const nextList = rows.map((r) => (r.id === reportId ? updatedReport! : r));
      await writeAppSettingJson(LEADER_SPG_REPORTS_FALLBACK_KEY, nextList);
    } else {
      const { data, error } = await supabase
        .from('leader_spg_daily_reports')
        .update({
          date_key: sanitized.dateKey,
          updated_at: nowIso,
          call_plan_target_count: sanitized.callPlanTargetCount,
          call_plan_realized_count: sanitized.callPlanRealizedCount,
          call_plan_stores_json: sanitized.callPlanStores,
          call_plan_notes: sanitized.callPlanNotes,
          sales_target_amount: sanitized.salesTargetAmount,
          sales_realized_amount: sanitized.salesRealizedAmount,
          sales_target_period_label: sanitized.salesTargetPeriodLabel,
          coaching_subordinate_ids_json: sanitized.coachingSubordinateIds,
          coaching_subordinate_names_json: sanitized.coachingSubordinateNames,
          coaching_notes: sanitized.coachingNotes,
          spg_attendance_snapshot_json: sanitized.spgAttendanceSnapshot,
          placements_json: sanitized.placements,
          subordinate_targets_json: sanitized.subordinateTargets,
          evaluations_json: sanitized.evaluations,
          competitor_info_json: sanitized.competitorInfo,
          event_summary_json: sanitized.eventSummary,
          store_checks_json: sanitized.storeChecks,
          photos_json: nextPhotos,
          follow_up_action_plan: sanitized.followUpActionPlan,
          follow_up_priority: sanitized.followUpPriority,
          asm_review_status: nextStatus,
        })
        .eq('id', reportId)
        .select()
        .single();
      if (error) throw new ApiError(error.message, 400);
      updatedReport = mapLeaderSpgDailyReportRow(data);
    }

    return {
      handled: true,
      data: {
        ok: true,
        report: updatedReport,
      } as T,
    };
  }

  if (leaderSpgUpdateMatch && method === 'DELETE') {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    const reportId = Number(leaderSpgUpdateMatch[1]);
    const { rows, usingFallback } = await loadAllLeaderSpgDailyReports();
    const existing = rows.find((r) => r.id === reportId);
    if (!existing) throw new ApiError('Laporan Harian Leader SPG tidak ditemukan.', 404);
    if (viewer.role !== 'Super Admin' && existing.userId !== viewer.id) {
      throw new ApiError('Anda hanya dapat menghapus laporan milik Anda sendiri.', 403);
    }

    const photoPaths = existing.photos.flatMap((p) => [p.photoFilename, p.photoUrl]);
    if (photoPaths.length > 0) {
      await deletePhotoObjectsFromStorage(supabase, photoPaths);
    }

    if (usingFallback) {
      const nextList = rows.filter((r) => r.id !== reportId);
      await writeAppSettingJson(LEADER_SPG_REPORTS_FALLBACK_KEY, nextList);
    } else {
      const { error } = await supabase
        .from('leader_spg_daily_reports')
        .delete()
        .eq('id', reportId);
      if (error) throw new ApiError(error.message, 400);
    }

    return { handled: true, data: { ok: true } as T };
  }

  const leaderSpgReviewMatch = pathname.match(
    /^\/api\/leader-spg\/daily-reports\/(\d+)\/review$/
  );
  if (leaderSpgReviewMatch && (method === 'POST' || method === 'PUT')) {
    const viewer = await verifySessionUser(authToken);
    if (!viewer) throw new ApiError('Unauthorized', 401);
    if (getRoleRank(viewer.role) < 3) {
      throw new ApiError(
        'Hanya Area Sales Manager (ASM) atau level di atasnya yang berwenang mereview laporan Leader SPG.',
        403
      );
    }
    const reportId = Number(leaderSpgReviewMatch[1]);
    const { rows, usingFallback } = await loadAllLeaderSpgDailyReports();
    const existing = rows.find((r) => r.id === reportId);
    if (!existing) throw new ApiError('Laporan Harian Leader SPG tidak ditemukan.', 404);

    if (viewer.role !== 'Super Admin') {
      const scope = await getScopedSubordinateIds(viewer);
      const allowedSet = new Set(scope.manageableSubordinates.map((s) => s.id));
      if (!allowedSet.has(existing.userId) && existing.userId !== viewer.id) {
        throw new ApiError('Laporan ini berada di luar cakupan wilayah atau tim Anda.', 403);
      }
    }

    const decisionRaw = String(bodyObj?.decision ?? bodyObj?.status ?? '').trim();
    const decision: LeaderSpgAsmReviewStatus =
      decisionRaw === 'approved'
        ? 'approved'
        : decisionRaw === 'revision_needed'
        ? 'revision_needed'
        : 'pending_review';
    const reviewNote = clampText(bodyObj?.reviewNote ?? bodyObj?.note, 1000);
    if (decision === 'revision_needed' && reviewNote.length < 3) {
      throw new ApiError('Catatan perbaikan wajib diisi minimal 3 karakter.', 400);
    }

    const nowIso = new Date().toISOString();
    let updatedReport: LeaderSpgDailyReport | null = null;
    if (usingFallback) {
      updatedReport = {
        ...existing,
        asmReviewStatus: decision,
        asmReviewNote: reviewNote,
        asmReviewedBy: viewer.id,
        asmReviewedByName: viewer.fullName,
        asmReviewedAt: nowIso,
        updatedAt: nowIso,
      };
      const nextList = rows.map((r) => (r.id === reportId ? updatedReport! : r));
      await writeAppSettingJson(LEADER_SPG_REPORTS_FALLBACK_KEY, nextList);
    } else {
      const { data, error } = await supabase
        .from('leader_spg_daily_reports')
        .update({
          asm_review_status: decision,
          asm_review_note: reviewNote,
          asm_reviewed_by: viewer.id,
          asm_reviewed_by_name: viewer.fullName,
          asm_reviewed_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', reportId)
        .select()
        .single();
      if (error) throw new ApiError(error.message, 400);
      updatedReport = mapLeaderSpgDailyReportRow(data);
    }

    return {
      handled: true,
      data: {
        ok: true,
        report: updatedReport,
      } as T,
    };
  }

  return { handled: false };
}

// ==================== LEADER SPG DAILY REPORT HELPERS ====================
function sanitizeRatingLevel(val: unknown): LeaderSpgRatingLevel {
  const s = String(val || '').trim();
  if (s === 'Kurang' || s === 'Cukup' || s === 'Baik') return s;
  return 'Baik';
}

function sanitizeStoreAvail(val: unknown): LeaderSpgStoreAvailStatus {
  return String(val || '').trim() === 'Tidak Tersedia' ? 'Tidak Tersedia' : 'Tersedia';
}

function sanitizeFreezerIssue(val: unknown, avail: LeaderSpgStoreAvailStatus): LeaderSpgFreezerIssueStatus {
  const s = String(val || '').trim();
  if (s === 'Freezer Rusak/Mati') return 'Freezer Rusak/Mati';
  if (s === 'Tidak Ada Freezer' || avail === 'Tidak Tersedia') return 'Tidak Ada Freezer';
  return 'Normal';
}

function sanitizeStockIssue(val: unknown, avail: LeaderSpgStoreAvailStatus): LeaderSpgStockIssueStatus {
  const s = String(val || '').trim();
  if (s === 'Stok Habis' || avail === 'Tidak Tersedia') return 'Stok Habis';
  if (s === 'Stok Menipis') return 'Stok Menipis';
  return 'Aman';
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapLeaderSpgDailyReportRow(row: any): LeaderSpgDailyReport {
  const rawPhotos = parseJsonSafe<any[]>(row.photos_json, []);
  const photos: LeaderSpgPhotoItem[] = (Array.isArray(rawPhotos) ? rawPhotos : [])
    .map((p: any): LeaderSpgPhotoItem | null => {
      const fn = String(p?.photoFilename || p?.filename || '').trim();
      const url = p?.photoUrl ? String(p.photoUrl) : fn ? resolveStorageUrl(fn) : '';
      if (!url) return null;
      return {
        photoFilename: fn || url,
        photoUrl: url,
        caption: clampText(p?.caption, 200),
        capturedAt: String(p?.capturedAt || row.reported_at || ''),
      };
    })
    .filter((x: LeaderSpgPhotoItem | null): x is LeaderSpgPhotoItem => x !== null);

  const compRaw = parseJsonSafe<any>(row.competitor_info_json, {});
  const evRaw = parseJsonSafe<any>(row.event_summary_json, {});

  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    userName: String(row.user_name || ''),
    userRole: (row.user_role || 'Leader SPG') as UserRole,
    areaId: row.area_id ? Number(row.area_id) : null,
    areaName: String(row.area_name || ''),
    dateKey: String(row.date_key || ''),
    reportedAt: String(row.reported_at || ''),
    updatedAt: row.updated_at ? String(row.updated_at) : null,
    callPlanTargetCount: Math.max(0, Number(row.call_plan_target_count || 0)),
    callPlanRealizedCount: Math.max(0, Number(row.call_plan_realized_count || 0)),
    callPlanStores: Array.isArray(parseJsonSafe(row.call_plan_stores_json, []))
      ? parseJsonSafe(row.call_plan_stores_json, [])
      : [],
    callPlanNotes: String(row.call_plan_notes || ''),
    salesTargetAmount: Math.max(0, Number(row.sales_target_amount || 0)),
    salesRealizedAmount: Math.max(0, Number(row.sales_realized_amount || 0)),
    salesTargetPeriodLabel: String(row.sales_target_period_label || ''),
    coachingSubordinateIds: Array.isArray(parseJsonSafe(row.coaching_subordinate_ids_json, []))
      ? parseJsonSafe(row.coaching_subordinate_ids_json, [])
      : [],
    coachingSubordinateNames: Array.isArray(parseJsonSafe(row.coaching_subordinate_names_json, []))
      ? parseJsonSafe(row.coaching_subordinate_names_json, [])
      : [],
    coachingNotes: String(row.coaching_notes || ''),
    spgAttendanceSnapshot: Array.isArray(parseJsonSafe(row.spg_attendance_snapshot_json, []))
      ? parseJsonSafe(row.spg_attendance_snapshot_json, [])
      : [],
    placements: Array.isArray(parseJsonSafe(row.placements_json, []))
      ? parseJsonSafe(row.placements_json, [])
      : [],
    subordinateTargets: Array.isArray(parseJsonSafe(row.subordinate_targets_json, []))
      ? parseJsonSafe(row.subordinate_targets_json, [])
      : [],
    evaluations: Array.isArray(parseJsonSafe(row.evaluations_json, []))
      ? parseJsonSafe(row.evaluations_json, [])
      : [],
    competitorInfo: {
      hasCompetitorActivity: Boolean(compRaw?.hasCompetitorActivity),
      brandName: String(compRaw?.brandName || ''),
      priceInfo: String(compRaw?.priceInfo || ''),
      promoInfo: String(compRaw?.promoInfo || ''),
      displayAndStockInfo: String(compRaw?.displayAndStockInfo || ''),
      notes: String(compRaw?.notes || ''),
    },
    eventSummary: {
      hasEvent: Boolean(evRaw?.hasEvent),
      eventName: String(evRaw?.eventName || ''),
      participatingSpgNames: Array.isArray(evRaw?.participatingSpgNames) ? evRaw.participatingSpgNames : [],
      activitiesSummary: String(evRaw?.activitiesSummary || ''),
      samplingAndSalesResult: String(evRaw?.samplingAndSalesResult || ''),
      obstacles: String(evRaw?.obstacles || ''),
    },
    storeChecks: Array.isArray(parseJsonSafe(row.store_checks_json, []))
      ? parseJsonSafe(row.store_checks_json, [])
      : [],
    photos,
    followUpActionPlan: String(row.follow_up_action_plan || ''),
    followUpPriority:
      row.follow_up_priority === 'Mendesak' || row.follow_up_priority === 'Penting'
        ? row.follow_up_priority
        : 'Normal',
    asmReviewStatus:
      row.asm_review_status === 'approved' || row.asm_review_status === 'revision_needed'
        ? row.asm_review_status
        : 'pending_review',
    asmReviewNote: String(row.asm_review_note || ''),
    asmReviewedBy: row.asm_reviewed_by ? Number(row.asm_reviewed_by) : null,
    asmReviewedByName: String(row.asm_reviewed_by_name || ''),
    asmReviewedAt: row.asm_reviewed_at ? String(row.asm_reviewed_at) : null,
    lat: row.lat !== null && row.lat !== undefined ? Number(row.lat) : null,
    lng: row.lng !== null && row.lng !== undefined ? Number(row.lng) : null,
    accuracy: row.accuracy !== null && row.accuracy !== undefined ? Number(row.accuracy) : null,
  };
}

export async function loadAllLeaderSpgDailyReports(): Promise<{
  rows: LeaderSpgDailyReport[];
  usingFallback: boolean;
}> {
  const supabase = getSupabaseClient();
  try {
    const { data, error } = await supabase
      .from('leader_spg_daily_reports')
      .select('*')
      .order('reported_at', { ascending: false })
      .limit(1000);
    if (!error && Array.isArray(data)) {
      return {
        rows: data.map(mapLeaderSpgDailyReportRow),
        usingFallback: false,
      };
    }
    if (error && !isMissingTableOrColumnError(error)) {
      if (isNetworkOrTimeoutError(error)) throw error;
      throw new ApiError(error.message || 'Gagal memuat laporan Leader SPG.', toSupabaseHttpStatus(error, 400), {
        code: error.code,
        details: error.details,
        hint: error.hint,
      });
    }
  } catch (err: any) {
    if (err instanceof ApiError || isNetworkOrTimeoutError(err)) throw err;
    if (!isMissingTableOrColumnError(err)) {
      throw new ApiError(err?.message || 'Gagal memuat laporan Leader SPG.', toSupabaseHttpStatus(err, 400), {
        code: err?.code,
        details: err?.details,
        hint: err?.hint,
      });
    }
  }

  const fb = await readAppSettingJson<LeaderSpgDailyReport[]>(LEADER_SPG_REPORTS_FALLBACK_KEY, []);
  return {
    rows: (Array.isArray(fb) ? fb : []).sort((a, b) =>
      String(b.reportedAt || '').localeCompare(String(a.reportedAt || ''))
    ),
    usingFallback: true,
  };
}

async function uploadLeaderSpgPhotos(
  rawPhotos: any[]
): Promise<LeaderSpgPhotoItem[]> {
  const out: LeaderSpgPhotoItem[] = [];
  for (let i = 0; i < Math.min(rawPhotos.length, 10); i++) {
    const item = rawPhotos[i];
    if (!item) continue;
    const rawDataUrl = String(item.dataUrl || item.photoBase64 || '').trim();
    const existingFn = String(item.existingFilename || item.photoFilename || '').trim();
    const existingUrl = String(item.photoUrl || '').trim();
    const capturedAt = String(item.capturedAt || new Date().toISOString());
    const caption = clampText(item.caption, 200);

    if (rawDataUrl.startsWith('data:image/')) {
      const uploaded = await uploadDataUrlWithPublicUrl(rawDataUrl, 'leader-spg-photos');
      out.push({
        photoFilename: uploaded.dbFilename || uploaded.storagePath,
        photoUrl: uploaded.publicUrl,
        caption,
        capturedAt,
      });
    } else if (existingFn || /^https?:\/\//i.test(existingUrl)) {
      out.push({
        photoFilename: existingFn || existingUrl,
        photoUrl: existingUrl || resolveStorageUrl(existingFn),
        caption,
        capturedAt,
      });
    }
  }
  return out;
}

function sanitizeLeaderSpgReportPayload(
  bodyObj: any,
  viewer: User,
  allowedSubMap: Map<number, { id: number; fullName: string; employeeCategory: EmployeeCategory }>,
  defaultDateKey: string
) {
  const rawDate = String(bodyObj?.dateKey || '').trim();
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : defaultDateKey;
  const resolveSubName = (subId: number, fallbackName: unknown) => {
    const found = allowedSubMap.get(subId);
    if (found) return found.fullName;
    if (viewer.role === 'Super Admin') return clampText(fallbackName, 120);
    return '';
  };

  const placements: LeaderSpgStorePlacement[] = (Array.isArray(bodyObj?.placements) ? bodyObj.placements : [])
    .slice(0, 60)
    .map((p: any, idx: number): LeaderSpgStorePlacement | null => {
      const subId = Number(p?.subordinateId || 0);
      const storeName = clampText(p?.storeName, 180);
      if (!subId || !storeName) return null;
      const subName = resolveSubName(subId, p?.subordinateName);
      if (!subName) return null;
      return {
        id: clampText(p?.id, 60) || `pl_${subId}_${idx}`,
        subordinateId: subId,
        subordinateName: subName,
        storeName,
        customerId: p?.customerId ? Number(p.customerId) : null,
        durationDays: Math.max(1, Math.min(365, Math.round(Number(p?.durationDays || 1) || 1))),
        startDate: /^\d{4}-\d{2}-\d{2}$/.test(String(p?.startDate || '')) ? String(p.startDate) : dateKey,
        endDate: /^\d{4}-\d{2}-\d{2}$/.test(String(p?.endDate || '')) ? String(p.endDate) : dateKey,
        schedulePattern: clampText(p?.schedulePattern, 100) || 'Harian',
        scheduleNotes: clampText(p?.scheduleNotes, 300),
      };
    })
    .filter((x: LeaderSpgStorePlacement | null): x is LeaderSpgStorePlacement => x !== null);

  const subordinateTargets: LeaderSpgSubordinateTarget[] = (
    Array.isArray(bodyObj?.subordinateTargets) ? bodyObj.subordinateTargets : []
  )
    .slice(0, 50)
    .map((t: any): LeaderSpgSubordinateTarget | null => {
      const subId = Number(t?.subordinateId || 0);
      if (!subId) return null;
      const subName = resolveSubName(subId, t?.subordinateName);
      if (!subName) return null;
      return {
        subordinateId: subId,
        subordinateName: subName,
        subordinateCategory: (allowedSubMap.get(subId)?.employeeCategory || t?.subordinateCategory || 'SPG/SPB') as EmployeeCategory,
        targetSalesAmount: Math.max(0, Math.round(Number(t?.targetSalesAmount || 0) || 0)),
        targetVisits: Math.max(0, Math.round(Number(t?.targetVisits || 0) || 0)),
        targetWorkNote: clampText(t?.targetWorkNote, 300),
      };
    })
    .filter((x: LeaderSpgSubordinateTarget | null): x is LeaderSpgSubordinateTarget => x !== null);

  const evaluations: LeaderSpgEvaluationItem[] = (
    Array.isArray(bodyObj?.evaluations) ? bodyObj.evaluations : []
  )
    .slice(0, 50)
    .map((ev: any): LeaderSpgEvaluationItem | null => {
      const subId = Number(ev?.subordinateId || 0);
      if (!subId) return null;
      const subName = resolveSubName(subId, ev?.subordinateName);
      if (!subName) return null;
      return {
        subordinateId: subId,
        subordinateName: subName,
        discipline: sanitizeRatingLevel(ev?.discipline),
        neatness: sanitizeRatingLevel(ev?.neatness),
        attitude: sanitizeRatingLevel(ev?.attitude),
        notes: clampText(ev?.notes, 400),
      };
    })
    .filter((x: LeaderSpgEvaluationItem | null): x is LeaderSpgEvaluationItem => x !== null);

  const storeChecks: LeaderSpgStoreCheckItem[] = (
    Array.isArray(bodyObj?.storeChecks) ? bodyObj.storeChecks : []
  )
    .slice(0, 40)
    .map((sc: any, idx: number): LeaderSpgStoreCheckItem | null => {
      const storeName = clampText(sc?.storeName, 180);
      if (!storeName) return null;
      const freezerStatus = sanitizeStoreAvail(sc?.freezerStatus);
      const bannerStatus = sanitizeStoreAvail(sc?.bannerStatus);
      const stockStatus = sanitizeStoreAvail(sc?.stockStatus);
      return {
        id: clampText(sc?.id, 60) || `sc_${idx}`,
        storeName,
        customerId: sc?.customerId ? Number(sc.customerId) : null,
        freezerStatus,
        freezerIssueStatus: sanitizeFreezerIssue(sc?.freezerIssueStatus, freezerStatus),
        freezerNote: clampText(sc?.freezerNote, 400),
        bannerStatus,
        bannerNote: clampText(sc?.bannerNote, 400),
        stockStatus,
        stockIssueStatus: sanitizeStockIssue(sc?.stockIssueStatus, stockStatus),
        stockNote: clampText(sc?.stockNote, 400),
      };
    })
    .filter((x: LeaderSpgStoreCheckItem | null): x is LeaderSpgStoreCheckItem => x !== null);

  const coachingSubordinateIds: number[] = [];
  const coachingSubordinateNames: string[] = [];
  for (const rawId of Array.isArray(bodyObj?.coachingSubordinateIds) ? bodyObj.coachingSubordinateIds : []) {
    const subId = Number(rawId);
    const subName = resolveSubName(subId, '');
    if (subId && subName && !coachingSubordinateIds.includes(subId)) {
      coachingSubordinateIds.push(subId);
      coachingSubordinateNames.push(subName);
    }
  }

  const spgAttendanceSnapshot: LeaderSpgSubordinateAttendanceSnapshot[] = (
    Array.isArray(bodyObj?.spgAttendanceSnapshot) ? bodyObj.spgAttendanceSnapshot : []
  )
    .slice(0, 60)
    .map((a: any) => ({
      userId: Number(a?.userId || 0),
      fullName: clampText(a?.fullName, 120),
      employeeCategory: (a?.employeeCategory || 'SPG/SPB') as EmployeeCategory,
      attendanceStatus: (a?.attendanceStatus || 'Belum Absen') as SpgDailyAttendanceState,
      checkInTime: a?.checkInTime ? String(a.checkInTime) : null,
      storeName: a?.storeName ? clampText(a.storeName, 160) : null,
    }))
    .filter((a: LeaderSpgSubordinateAttendanceSnapshot) => a.userId > 0 && Boolean(a.fullName));

  const comp = bodyObj?.competitorInfo || {};
  const competitorInfo: LeaderSpgCompetitorInfo = {
    hasCompetitorActivity: Boolean(comp?.hasCompetitorActivity),
    brandName: clampText(comp?.brandName, 150),
    priceInfo: clampText(comp?.priceInfo, 300),
    promoInfo: clampText(comp?.promoInfo, 300),
    displayAndStockInfo: clampText(comp?.displayAndStockInfo, 300),
    notes: clampText(comp?.notes, 500),
  };

  const evSum = bodyObj?.eventSummary || {};
  const eventSummary: LeaderSpgEventSummary = {
    hasEvent: Boolean(evSum?.hasEvent),
    eventName: clampText(evSum?.eventName, 180),
    participatingSpgNames: (Array.isArray(evSum?.participatingSpgNames) ? evSum.participatingSpgNames : [])
      .map((s: any) => clampText(s, 100))
      .filter(Boolean)
      .slice(0, 20),
    activitiesSummary: clampText(evSum?.activitiesSummary, 600),
    samplingAndSalesResult: clampText(evSum?.samplingAndSalesResult, 500),
    obstacles: clampText(evSum?.obstacles, 500),
  };

  const priorityRaw = String(bodyObj?.followUpPriority || '').trim();
  const followUpPriority: LeaderSpgFollowUpPriority =
    priorityRaw === 'Mendesak' || priorityRaw === 'Penting' ? priorityRaw : 'Normal';

  return {
    dateKey,
    callPlanTargetCount: Math.max(0, Math.round(Number(bodyObj?.callPlanTargetCount || 0) || 0)),
    callPlanRealizedCount: Math.max(0, Math.round(Number(bodyObj?.callPlanRealizedCount || 0) || 0)),
    callPlanStores: (Array.isArray(bodyObj?.callPlanStores) ? bodyObj.callPlanStores : [])
      .map((s: any) => clampText(s, 160))
      .filter(Boolean)
      .slice(0, 40),
    callPlanNotes: clampText(bodyObj?.callPlanNotes, 600),
    salesTargetAmount: Math.max(0, Math.round(Number(bodyObj?.salesTargetAmount || 0) || 0)),
    salesRealizedAmount: Math.max(0, Math.round(Number(bodyObj?.salesRealizedAmount || 0) || 0)),
    salesTargetPeriodLabel: clampText(bodyObj?.salesTargetPeriodLabel, 80) || 'Harian',
    coachingSubordinateIds,
    coachingSubordinateNames,
    coachingNotes: clampText(bodyObj?.coachingNotes, 1200),
    spgAttendanceSnapshot,
    placements,
    subordinateTargets,
    evaluations,
    competitorInfo,
    eventSummary,
    storeChecks,
    followUpActionPlan: clampText(bodyObj?.followUpActionPlan, 1200),
    followUpPriority,
    lat: bodyObj?.lat !== null && bodyObj?.lat !== undefined && Number.isFinite(Number(bodyObj.lat)) ? Number(bodyObj.lat) : null,
    lng: bodyObj?.lng !== null && bodyObj?.lng !== undefined && Number.isFinite(Number(bodyObj.lng)) ? Number(bodyObj.lng) : null,
    accuracy: bodyObj?.accuracy !== null && bodyObj?.accuracy !== undefined && Number.isFinite(Number(bodyObj.accuracy)) ? Number(bodyObj.accuracy) : null,
  };
}

