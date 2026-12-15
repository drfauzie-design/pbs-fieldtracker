import {
  getRoleRank,
  NOO_REGISTRATION_STATUS_LABELS,
  NooOutlet,
  NooRegistrationStatus,
} from '../types';
import { apiFetch } from './api';

export interface NooChecklistState {
  formFilled: boolean;
  ktpCompleted: boolean;
  npwpCompleted: boolean;
  siupCompleted: boolean;
  registrationStatus: NooRegistrationStatus;
}

export type NooChecklistKey = 'formFilled' | 'ktpCompleted' | 'npwpCompleted' | 'siupCompleted';

export interface NooChecklistItemDef {
  key: NooChecklistKey;
  label: string;
  shortLabel: string;
  compactLabel: string;
  optional?: boolean;
}

export const NOO_CHECKLIST_ITEMS: readonly NooChecklistItemDef[] = [
  { key: 'formFilled', label: 'Mengisi Form', shortLabel: 'Form', compactLabel: 'Mengisi Form' },
  { key: 'ktpCompleted', label: 'KTP', shortLabel: 'KTP', compactLabel: 'KTP' },
  { key: 'npwpCompleted', label: 'NPWP', shortLabel: 'NPWP', compactLabel: 'NPWP' },
  {
    key: 'siupCompleted',
    label: 'SIUP (Opsional)',
    shortLabel: 'SIUP',
    compactLabel: 'SIUP (Ops)',
    optional: true,
  },
] as const;

export const NOO_OUTLET_TYPE_OPTIONS = [
  'Toko Sembako',
  'Warung / Retail',
  'Grosir / Agen',
  'Minimarket',
  'Horeka (Hotel/Resto/Kafe)',
  'Lainnya',
] as const;

export function normalizeNooRegistrationStatus(raw: unknown): NooRegistrationStatus {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
  if (s === 'telah_disetujui' || s === 'disetujui' || s === 'approved' || s === 'aktif') {
    return 'telah_disetujui';
  }
  return 'sedang_proses_registrasi';
}

export function isNooApproved(raw: unknown): boolean {
  return normalizeNooRegistrationStatus(raw) === 'telah_disetujui';
}

export function getNooRegistrationStatusLabel(raw: unknown): string {
  return NOO_REGISTRATION_STATUS_LABELS[normalizeNooRegistrationStatus(raw)];
}

export function isNooMandatoryChecklistComplete(item: {
  formFilled?: boolean;
  ktpCompleted?: boolean;
  npwpCompleted?: boolean;
}): boolean {
  return Boolean(item.formFilled && item.ktpCompleted && item.npwpCompleted);
}

export function formatNooChecklistInlineText(item: {
  formFilled?: boolean;
  ktpCompleted?: boolean;
  npwpCompleted?: boolean;
  siupCompleted?: boolean;
}): string {
  return NOO_CHECKLIST_ITEMS.map(
    (def) => `${def.shortLabel} ${item[def.key] ? '✓' : '—'}`
  ).join(' · ');
}

export function formatNooChecklistCsvText(item: {
  formFilled?: boolean;
  ktpCompleted?: boolean;
  npwpCompleted?: boolean;
  siupCompleted?: boolean;
}): string {
  return NOO_CHECKLIST_ITEMS.map(
    (def) => `${def.shortLabel}(${item[def.key] ? 'Ya' : 'Belum'})`
  ).join(', ');
}

export function resolveNooChecklistFromRow(
  row: any,
  fallbackMeta?: Partial<NooChecklistState> | null
): NooChecklistState {
  const hasColForm = row?.form_filled !== undefined || row?.formFilled !== undefined;
  const hasColKtp = row?.ktp_completed !== undefined || row?.ktpCompleted !== undefined;
  const hasColNpwp = row?.npwp_completed !== undefined || row?.npwpCompleted !== undefined;
  const hasColSiup = row?.siup_completed !== undefined || row?.siupCompleted !== undefined;
  const hasColStatus =
    (row?.registration_status !== undefined &&
      row?.registration_status !== null &&
      row?.registration_status !== '') ||
    (row?.registrationStatus !== undefined &&
      row?.registrationStatus !== null &&
      row?.registrationStatus !== '');

  return {
    formFilled: hasColForm
      ? Boolean(row.form_filled ?? row.formFilled)
      : Boolean(fallbackMeta?.formFilled),
    ktpCompleted: hasColKtp
      ? Boolean(row.ktp_completed ?? row.ktpCompleted)
      : Boolean(fallbackMeta?.ktpCompleted),
    npwpCompleted: hasColNpwp
      ? Boolean(row.npwp_completed ?? row.npwpCompleted)
      : Boolean(fallbackMeta?.npwpCompleted),
    siupCompleted: hasColSiup
      ? Boolean(row.siup_completed ?? row.siupCompleted)
      : Boolean(fallbackMeta?.siupCompleted),
    registrationStatus: hasColStatus
      ? normalizeNooRegistrationStatus(row.registration_status ?? row.registrationStatus)
      : normalizeNooRegistrationStatus(fallbackMeta?.registrationStatus),
  };
}

export function mergeNooChecklistPatch(
  current: NooChecklistState,
  patch: Partial<NooChecklistState> | null | undefined
): { next: NooChecklistState; statusChanged: boolean } {
  const requestedStatus =
    patch?.registrationStatus !== undefined
      ? normalizeNooRegistrationStatus(patch.registrationStatus)
      : current.registrationStatus;

  const next: NooChecklistState = {
    formFilled: patch?.formFilled !== undefined ? Boolean(patch.formFilled) : current.formFilled,
    ktpCompleted: patch?.ktpCompleted !== undefined ? Boolean(patch.ktpCompleted) : current.ktpCompleted,
    npwpCompleted:
      patch?.npwpCompleted !== undefined ? Boolean(patch.npwpCompleted) : current.npwpCompleted,
    siupCompleted:
      patch?.siupCompleted !== undefined ? Boolean(patch.siupCompleted) : current.siupCompleted,
    registrationStatus: requestedStatus,
  };

  return {
    next,
    statusChanged:
      patch?.registrationStatus !== undefined && requestedStatus !== current.registrationStatus,
  };
}

export interface NormalizedNooInput {
  outletName: string;
  outletAddress: string;
  outletOwner: string;
  outletPhone: string;
  outletType: string;
  outletPotential: string;
  areaId: number | null;
  areaName: string;
  subAreaName: string;
  lat: number | null;
  lng: number | null;
  notes: string;
  fieldNotes: string;
  formFilled: boolean;
  ktpCompleted: boolean;
  npwpCompleted: boolean;
  siupCompleted: boolean;
  registrationStatus: NooRegistrationStatus;
}

export function normalizeNooPatchFields(
  bodyObj: Record<string, any> | null | undefined,
  fallback: Partial<NormalizedNooInput>
): Omit<NormalizedNooInput, 'formFilled' | 'ktpCompleted' | 'npwpCompleted' | 'siupCompleted' | 'registrationStatus'> {
  const parseOptNum = (raw: unknown, fb: number | null | undefined): number | null => {
    if (raw === undefined) return fb ?? null;
    if (raw === null || raw === '') return fb ?? null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : fb ?? null;
  };
  return {
    outletName:
      bodyObj?.outletName !== undefined
        ? String(bodyObj.outletName).trim()
        : String(fallback.outletName || '').trim(),
    outletAddress:
      bodyObj?.outletAddress !== undefined
        ? String(bodyObj.outletAddress).trim()
        : String(fallback.outletAddress || '').trim(),
    outletOwner:
      bodyObj?.outletOwner !== undefined
        ? String(bodyObj.outletOwner).trim()
        : String(fallback.outletOwner || '').trim(),
    outletPhone:
      bodyObj?.outletPhone !== undefined
        ? String(bodyObj.outletPhone).trim()
        : String(fallback.outletPhone || '').trim(),
    outletType:
      bodyObj?.outletType !== undefined
        ? String(bodyObj.outletType).trim()
        : String(fallback.outletType || 'Toko Sembako').trim(),
    outletPotential:
      bodyObj?.outletPotential !== undefined
        ? String(bodyObj.outletPotential).trim()
        : String(fallback.outletPotential || '').trim(),
    areaId:
      bodyObj?.areaId !== undefined
        ? bodyObj.areaId
          ? Number(bodyObj.areaId)
          : null
        : fallback.areaId ?? null,
    areaName:
      bodyObj?.areaName !== undefined
        ? String(bodyObj.areaName).trim()
        : String(fallback.areaName || '').trim(),
    subAreaName:
      bodyObj?.subAreaName !== undefined
        ? String(bodyObj.subAreaName).trim()
        : String(fallback.subAreaName || '').trim(),
    lat: parseOptNum(bodyObj?.lat, fallback.lat),
    lng: parseOptNum(bodyObj?.lng, fallback.lng),
    notes:
      bodyObj?.notes !== undefined
        ? String(bodyObj.notes).trim()
        : String(fallback.notes || '').trim(),
    fieldNotes:
      bodyObj?.fieldNotes !== undefined
        ? String(bodyObj.fieldNotes).trim()
        : String(fallback.fieldNotes || '').trim(),
  };
}

export interface HierarchyUserLike {
  id: number | string;
  leader_id?: number | string | null;
  leaderId?: number | string | null;
  role?: string;
  full_name?: string;
  fullName?: string;
  area_id?: number | string | null;
  areaId?: number | string | null;
  area_ids_json?: unknown;
  areaIds?: number[];
  [key: string]: any;
}

export interface NooHierarchyScope<TUser extends HierarchyUserLike = any> {
  viewerId: number;
  viewerRank: number;
  isSuperAdmin: boolean;
  userById: Map<number, TUser>;
  subordinateUserIds: Set<number>;
  allowedCreatorUserIds: Set<number>;
  canViewCreator: (creatorUserId: number | null | undefined) => boolean;
  canEditCreator: (creatorUserId: number | null | undefined) => boolean;
  canApproveCreator: (creatorUserId: number | null | undefined) => boolean;
  canDeleteCreator: (creatorUserId: number | null | undefined) => boolean;
  scopeDescription: string;
}

/**
 * Computes all direct and indirect subordinate user IDs recursively via BFS
 * using `leader_id` / `leaderId`, guarding against cycles.
 */
export function resolveRecursiveSubordinateIds<TUser extends HierarchyUserLike>(
  viewerId: number,
  rawUsers: TUser[]
): { userById: Map<number, TUser>; subordinateUserIds: Set<number> } {
  const userById = new Map<number, TUser>();
  const childrenByLeader = new Map<number, number[]>();

  for (const u of rawUsers || []) {
    const uid = Number(u.id);
    if (!Number.isInteger(uid) || uid <= 0) continue;
    userById.set(uid, u);
    const rawLid = u.leader_id !== undefined ? u.leader_id : u.leaderId;
    const lid = rawLid !== null && rawLid !== undefined && rawLid !== '' ? Number(rawLid) : null;
    if (lid && Number.isInteger(lid) && lid > 0 && lid !== uid) {
      const list = childrenByLeader.get(lid) || [];
      list.push(uid);
      childrenByLeader.set(lid, list);
    }
  }

  const subordinateUserIds = new Set<number>();
  const queue: number[] = [viewerId];
  const visited = new Set<number>([viewerId]);

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const children = childrenByLeader.get(currentId) || [];
    for (const childId of children) {
      if (!visited.has(childId)) {
        visited.add(childId);
        subordinateUserIds.add(childId);
        queue.push(childId);
      }
    }
  }

  return { userById, subordinateUserIds };
}

/**
 * Strict recursive hierarchy resolver for NOO (New Open Outlet):
 * - Sales (no subordinates): can ONLY view/edit NOO created by themselves.
 * - Upline managers (Leader, ASM, RSM, NSM, etc.): can ONLY view/manage NOO created by
 *   themselves OR by any direct/indirect subordinate in their recursive `leader_id` chain.
 * - Super Admin: root of the organization hierarchy.
 * No area-based bleed or peer visibility is permitted.
 */
export function resolveNooHierarchyScope<TUser extends HierarchyUserLike = any>(
  viewer: { id: number; role: string; fullName?: string },
  rawUsers: TUser[]
): NooHierarchyScope<TUser> {
  const viewerId = Number(viewer.id);
  const viewerRank = getRoleRank(viewer.role);
  const isSuperAdmin = viewer.role === 'Super Admin';
  const { userById, subordinateUserIds } = resolveRecursiveSubordinateIds(viewerId, rawUsers);

  const allowedCreatorUserIds = new Set<number>([viewerId, ...subordinateUserIds]);

  const canViewCreator = (creatorUserId: number | null | undefined): boolean => {
    if (isSuperAdmin) return true;
    const cid = Number(creatorUserId || 0);
    if (!cid) return false;
    return allowedCreatorUserIds.has(cid);
  };

  const canEditCreator = (creatorUserId: number | null | undefined): boolean =>
    canViewCreator(creatorUserId);

  const canApproveCreator = (creatorUserId: number | null | undefined): boolean => {
    if (isSuperAdmin) return true;
    const cid = Number(creatorUserId || 0);
    if (!cid || !allowedCreatorUserIds.has(cid)) return false;
    if (subordinateUserIds.has(cid)) return true;
    if (cid === viewerId && viewerRank >= 2) return true;
    return false;
  };

  const canDeleteCreator = (creatorUserId: number | null | undefined): boolean => {
    if (isSuperAdmin) return true;
    if (viewerRank < 3) return false;
    return canViewCreator(creatorUserId);
  };

  const scopeDescription = isSuperAdmin
    ? 'Seluruh hirarki organisasi (Super Admin)'
    : subordinateUserIds.size > 0
    ? `NOO milik Anda + ${subordinateUserIds.size} bawahan dalam rantai hirarki`
    : 'Hanya NOO yang Anda buat sendiri';

  return {
    viewerId,
    viewerRank,
    isSuperAdmin,
    userById,
    subordinateUserIds,
    allowedCreatorUserIds,
    canViewCreator,
    canEditCreator,
    canApproveCreator,
    canDeleteCreator,
    scopeDescription,
  };
}

/**
 * Shared general visibility scope resolver (Monitoring, Store Drilldown, Employee Drilldown).
 * Preserves NOO hierarchy scope separately via `nooHierarchy`.
 */
export function resolveGeneralVisibilityScope<TUser extends HierarchyUserLike = any>(
  viewer: {
    id: number;
    role: string;
    fullName?: string;
    areaId?: number | null;
    areaIds?: number[];
  },
  rawUsers: TUser[],
  areaMap: Map<number, { name?: string }>,
  parseAreaIdsFn: (areaIdsRaw: unknown, fallbackAreaId?: unknown) => number[]
) {
  const nooHierarchy = resolveNooHierarchyScope(viewer, rawUsers);
  const viewerId = nooHierarchy.viewerId;
  const viewerRank = nooHierarchy.viewerRank;
  const viewerAreaIds = parseAreaIdsFn(viewer.areaIds, viewer.areaId);
  const allowedGeneralUserIds = new Set<number>();
  let scopeDescription = `Aktivitas pribadi ${viewer.fullName || 'Anda'}`;

  if (viewerRank >= 5) {
    for (const u of rawUsers || []) {
      if (viewer.role !== 'Super Admin' && u.role === 'Super Admin') continue;
      allowedGeneralUserIds.add(Number(u.id));
    }
    scopeDescription = 'Cakupan Seluruh Wilayah (Super Admin / Nasional)';
  } else if (viewerRank >= 3) {
    for (const uid of nooHierarchy.allowedCreatorUserIds) allowedGeneralUserIds.add(uid);
    for (const u of rawUsers || []) {
      if (u.role === 'Super Admin') continue;
      const uAreas = parseAreaIdsFn(u.area_ids_json ?? u.areaIds, u.area_id ?? u.areaId);
      if (viewerAreaIds.length > 0 && uAreas.some((aid) => viewerAreaIds.includes(aid))) {
        allowedGeneralUserIds.add(Number(u.id));
      }
    }
    scopeDescription =
      viewerAreaIds.length > 0
        ? `Cakupan Wilayah: ${viewerAreaIds
            .map((id) => areaMap.get(id)?.name)
            .filter(Boolean)
            .join(', ')}`
        : `Cakupan Tim ${viewer.fullName || ''}`;
  } else if (viewerRank === 2) {
    for (const uid of nooHierarchy.allowedCreatorUserIds) allowedGeneralUserIds.add(uid);
    scopeDescription = `Cakupan Tim Leader (${nooHierarchy.subordinateUserIds.size} bawahan)`;
  } else {
    allowedGeneralUserIds.add(viewerId);
    scopeDescription = `Aktivitas pribadi ${viewer.fullName || 'Anda'}`;
  }

  const canAccessGeneralUser = (targetUserId: number): boolean =>
    allowedGeneralUserIds.has(Number(targetUserId));

  return {
    viewerId,
    viewerRank,
    viewerAreaIds,
    nooHierarchy,
    allowedGeneralUserIds,
    scopeDescription,
    canAccessGeneralUser,
  };
}

export type NooStatusChecklistPatch = Partial<NooChecklistState>;

/**
 * Unified client action for updating NOO checklist booleans & registration status.
 * Supports updating by `nooOutletId` (including negative bridged IDs) or by `salesRepReportId`.
 */
export async function updateNooStatusOrChecklist(
  target: { nooOutletId?: number | null; salesRepReportId?: number | null },
  patch: NooStatusChecklistPatch
): Promise<{ outlet?: NooOutlet; ok?: boolean }> {
  if (target.nooOutletId !== undefined && target.nooOutletId !== null && target.nooOutletId !== 0) {
    return apiFetch<{ outlet: NooOutlet }>(`/api/noo-outlets/${target.nooOutletId}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  }
  if (target.salesRepReportId && target.salesRepReportId > 0) {
    return apiFetch<{ ok: boolean; nooOutlet?: NooOutlet }>(
      `/api/sales-rep/reports/${target.salesRepReportId}/noo-status`,
      {
        method: 'PUT',
        body: JSON.stringify(patch),
      }
    );
  }
  throw new Error('ID outlet NOO atau laporan NOO tidak valid.');
}
