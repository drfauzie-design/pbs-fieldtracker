import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Layers,
  MapPin,
  Maximize2,
  Megaphone,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Send,
  Sliders,
  Sparkles,
  Target,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  Announcement,
  DEFAULT_FROZEN_FOOD_QUESTIONS,
  EVENT_CATEGORY_OPTIONS,
  EventActivityPhoto,
  EventActivityRecord,
  EventActivityStatus,
  EventAreaOption,
  EventCategoryType,
  EventDailyActivityKind,
  EventMonthlyTarget,
  EventQuestionnaireConfig,
  EventQuestionType,
  EventScaleType,
  EventSubordinateOption,
  EventSurveyQuestion,
  EventSurveyResponse,
  EventViewerScope,
  getRoleRank,
  getSurveySourceLabel,
  LightboxPhoto,
  SurveySubmissionSource,
  User,
} from '../types';
import { apiFetch } from '../utils/api';
import { shouldTreatAsOfflineError } from '../utils/apiError';
import { compressImageFileClientSide, DAILY_PHOTO_STANDARD_LIMIT } from '../utils/watermark';
import { AssistedSurveyInputPanel } from './AssistedSurveyInputPanel';

interface EventTeamWorkspacePanelProps {
  currentUser: User;
  isOnline?: boolean;
  enqueueOffline?: (action: any) => Promise<any> | any;
  onFeedback?: (msg: { type: 'ok' | 'err'; text: string }) => void;
  onOpenPhoto?: (photo: LightboxPhoto) => void;
  todayPhotoCount?: number;
}

type EventSubTab = 'kegiatan' | 'kuesioner' | 'rekap' | 'target' | 'pengumuman';

export const EventTeamWorkspacePanel: React.FC<EventTeamWorkspacePanelProps> = ({
  currentUser,
  isOnline = true,
  enqueueOffline,
  onFeedback,
  onOpenPhoto,
  todayPhotoCount = 0,
}) => {
  const [activeTab, setActiveTab] = useState<EventSubTab>('kegiatan');
  const [loading, setLoading] = useState(false);
  const [showEventFilterBar, setShowEventFilterBar] = useState(false);
  const [questionnaireRecapCollapsed, setQuestionnaireRecapCollapsed] = useState(true);
  const [subordinateBreakdownCollapsed, setSubordinateBreakdownCollapsed] = useState(true);

  // Data states
  const [activities, setActivities] = useState<EventActivityRecord[]>([]);
  const [questionnaire, setQuestionnaire] = useState<EventQuestionnaireConfig>({
    title: 'Kuesioner Pengunjung Frozen Food',
    subtitle: 'Bantu kami memberikan produk frozen food terbaik.',
    description: 'Bantu kami memberikan produk frozen food terbaik.',
    updatedAt: new Date().toISOString(),
    questions: [...DEFAULT_FROZEN_FOOD_QUESTIONS],
  });
  const [responses, setResponses] = useState<EventSurveyResponse[]>([]);
  const [monthlyTarget, setMonthlyTarget] = useState<EventMonthlyTarget>({
    monthKey: new Date().toISOString().slice(0, 7),
    targetTotalEvents: 10,
    targetSmallCount: 5,
    targetMediumCount: 4,
    targetLargeCount: 1,
    notes: '',
  });
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);

  // Selected session for QR generator
  const [selectedSessionCode, setSelectedSessionCode] = useState<string>('GENERAL');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);

  // Activity form states
  const [editingActivityId, setEditingActivityId] = useState<number | null>(null);
  const [actKind, setActKind] = useState<EventDailyActivityKind>('event');
  const [actCategory, setActCategory] = useState<EventCategoryType>('Icip-icip');
  const [actCustomCategory, setActCustomCategory] = useState('');
  const [actTitle, setActTitle] = useState('');
  const [actLocation, setActLocation] = useState('');
  const [actDateKey, setActDateKey] = useState(new Date().toISOString().split('T')[0]);
  const [actScale, setActScale] = useState<EventScaleType>('kecil');
  const [actEstimatedReach, setActEstimatedReach] = useState(100);
  const [actStatus, setActStatus] = useState<EventActivityStatus>('planned');
  const [actActualParticipants, setActActualParticipants] = useState(0);
  const [actSummary, setActSummary] = useState('');
  const [actObstacles, setActObstacles] = useState('');
  const [actSuggestions, setActSuggestions] = useState('');
  const [actNotes, setActNotes] = useState('');
  const [actPhotos, setActPhotos] = useState<Array<{ dataUrl?: string; existingFilename?: string; photoUrl?: string }>>([]);
  const [compressingPhoto, setCompressingPhoto] = useState(false);
  const [submittingAct, setSubmittingAct] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Questionnaire editor states
  const [editableQuestions, setEditableQuestions] = useState<EventSurveyQuestion[]>([
    ...DEFAULT_FROZEN_FOOD_QUESTIONS,
  ]);
  const [savingQuestions, setSavingQuestions] = useState(false);

  // Target editor states
  const [targetMonth, setTargetMonth] = useState(new Date().toISOString().slice(0, 7));
  const [targetTotal, setTargetTotal] = useState(10);
  const [targetSmall, setTargetSmall] = useState(5);
  const [targetMed, setTargetMed] = useState(4);
  const [targetLrg, setTargetLrg] = useState(1);
  const [targetNotes, setTargetNotes] = useState('');
  const [savingTarget, setSavingTarget] = useState(false);

  // Announcement submission states
  const [annTitle, setAnnTitle] = useState('');
  const [annContent, setAnnContent] = useState('');
  const [annPriority, setAnnPriority] = useState<'normal' | 'important' | 'urgent'>('normal');
  const [annStartDate, setAnnStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [annEndDate, setAnnEndDate] = useState(
    new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0]
  );
  const [submittingAnn, setSubmittingAnn] = useState(false);

  // Scope and superior filtering states
  const [viewerScope, setViewerScope] = useState<EventViewerScope | null>(null);
  const [subordinateOptions, setSubordinateOptions] = useState<EventSubordinateOption[]>([]);
  const [areaOptions, setAreaOptions] = useState<EventAreaOption[]>([]);

  // Filter states for superiors & admin
  const [selectedSubordinateFilter, setSelectedSubordinateFilter] = useState<string>('ALL');
  const [selectedAreaFilter, setSelectedAreaFilter] = useState<string>('ALL');
  const [filterStartDate, setFilterStartDate] = useState<string>('');
  const [filterEndDate, setFilterEndDate] = useState<string>('');
  const [selectedKindFilter, setSelectedKindFilter] = useState<string>('all');
  const [selectedScaleFilter, setSelectedScaleFilter] = useState<string>('all');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<string>('all');

  // Creator selection for superiors when recording a report on behalf of an event staff
  const [formTargetUserId, setFormTargetUserId] = useState<number | null>(null);

  // Filter & assisted input mode for questionnaire responses
  const [responseFilterSession, setResponseFilterSession] = useState('ALL');
  const [responseFilterSource, setResponseFilterSource] = useState<'ALL' | SurveySubmissionSource>('ALL');
  const [showAssistedForm, setShowAssistedForm] = useState(false);

  const isEventStaff = currentUser.employeeCategory === 'Event';
  const isSuperior = getRoleRank(currentUser.role) >= 2 || Boolean(viewerScope?.isSuperior);
  const isSuperAdminOrAdmin = getRoleRank(currentUser.role) >= 6 || Boolean(viewerScope?.isSuperAdmin);
  const canCreateActivity = viewerScope?.canCreateActivity ?? (isEventStaff || isSuperAdminOrAdmin);
  const canManageQuestionnaire = viewerScope?.canManageQuestionnaire ?? (isEventStaff || isSuperAdminOrAdmin);
  const canManageTarget = viewerScope?.canManageTarget ?? (isEventStaff || isSuperior || isSuperAdminOrAdmin);
  const canSubmitAnnouncement = viewerScope?.canSubmitAnnouncement ?? (isEventStaff || isSuperAdminOrAdmin);

  const handleResetFilters = () => {
    setSelectedSubordinateFilter('ALL');
    setSelectedAreaFilter('ALL');
    setFilterStartDate('');
    setFilterEndDate('');
    setSelectedKindFilter('all');
    setSelectedScaleFilter('all');
    setSelectedStatusFilter('all');
  };

  // Load dashboard data
  const loadDashboardData = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (targetMonth) params.set('month', targetMonth);
      if (selectedSubordinateFilter && selectedSubordinateFilter !== 'ALL') {
        params.set('subordinateId', selectedSubordinateFilter);
      }
      if (selectedAreaFilter && selectedAreaFilter !== 'ALL') {
        params.set('areaId', selectedAreaFilter);
      }
      if (filterStartDate) params.set('startDate', filterStartDate);
      if (filterEndDate) params.set('endDate', filterEndDate);
      if (selectedKindFilter && selectedKindFilter !== 'all') {
        params.set('activityKind', selectedKindFilter);
      }
      if (selectedScaleFilter && selectedScaleFilter !== 'all') {
        params.set('eventScale', selectedScaleFilter);
      }
      if (selectedStatusFilter && selectedStatusFilter !== 'all') {
        params.set('status', selectedStatusFilter);
      }

      const res = await apiFetch<any>(`/api/event/dashboard?${params.toString()}`);
      if (res) {
        if (Array.isArray(res.activities)) setActivities(res.activities);
        if (res.questionnaire?.questions) {
          setQuestionnaire(res.questionnaire);
          setEditableQuestions(res.questionnaire.questions);
        }
        if (Array.isArray(res.responses)) setResponses(res.responses);
        if (res.monthlyTarget) {
          setMonthlyTarget(res.monthlyTarget);
          setTargetTotal(res.monthlyTarget.targetTotalEvents || 0);
          setTargetSmall(res.monthlyTarget.targetSmallCount || 0);
          setTargetMed(res.monthlyTarget.targetMediumCount || 0);
          setTargetLrg(res.monthlyTarget.targetLargeCount || 0);
          setTargetNotes(res.monthlyTarget.notes || '');
        }
        if (Array.isArray(res.announcements)) setAnnouncements(res.announcements);
        if (res.viewerScope) setViewerScope(res.viewerScope);
        if (Array.isArray(res.subordinateOptions)) setSubordinateOptions(res.subordinateOptions);
        if (Array.isArray(res.areaOptions)) setAreaOptions(res.areaOptions);
      }
    } catch (err: any) {
      console.warn('Gagal memuat modul event:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboardData();
  }, [
    targetMonth,
    selectedSubordinateFilter,
    selectedAreaFilter,
    filterStartDate,
    filterEndDate,
    selectedKindFilter,
    selectedScaleFilter,
    selectedStatusFilter,
  ]);

  // Generate QR Code when selectedSessionCode changes
  const surveyPublicUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    if (selectedSessionCode === 'GENERAL') {
      return `${origin}/?survey=GENERAL`;
    }
    return `${origin}/?survey=${encodeURIComponent(selectedSessionCode)}`;
  }, [selectedSessionCode]);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(surveyPublicUrl, {
      width: 320,
      margin: 2,
      color: {
        dark: '#1e293b',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch((e) => console.error('Gagal generate QR Code:', e));
    return () => {
      active = false;
    };
  }, [surveyPublicUrl]);

  // Handlers for Activity Form
  const resetActivityForm = () => {
    setEditingActivityId(null);
    setFormTargetUserId(null);
    setActKind('event');
    setActCategory('Icip-icip');
    setActCustomCategory('');
    setActTitle('');
    setActLocation('');
    setActDateKey(new Date().toISOString().split('T')[0]);
    setActScale('kecil');
    setActEstimatedReach(100);
    setActStatus('planned');
    setActActualParticipants(0);
    setActSummary('');
    setActObstacles('');
    setActSuggestions('');
    setActNotes('');
    setActPhotos([]);
  };

  const handleEditActivity = (act: EventActivityRecord) => {
    setEditingActivityId(act.id);
    setFormTargetUserId(act.userId || null);
    setActKind(act.activityKind);
    setActCategory(act.eventCategory || 'Icip-icip');
    setActCustomCategory(act.customEventCategory || '');
    setActTitle(act.title);
    setActLocation(act.location);
    setActDateKey(act.dateKey);
    setActScale(act.eventScale);
    setActEstimatedReach(act.estimatedReach);
    setActStatus(act.status);
    setActActualParticipants(act.actualParticipants || 0);
    setActSummary(act.summary || '');
    setActObstacles(act.obstacles || '');
    setActSuggestions(act.suggestions || '');
    setActNotes(act.notes || '');
    setActPhotos(
      act.photos.map((p) => ({
        existingFilename: p.photoFilename,
        photoUrl: p.photoUrl,
      }))
    );
    setActiveTab('kegiatan');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Check if current user is authorized to edit or delete this activity
  const canEditOrDelete = (act: EventActivityRecord) => {
    if (isSuperAdminOrAdmin) return true;
    if (act.userId === currentUser.id) return true;
    return false;
  };

  const handlePhotoFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    if (actPhotos.length + files.length > 8) {
      onFeedback?.({ type: 'err', text: 'Maksimal 8 foto dokumentasi per kegiatan.' });
      return;
    }

    setCompressingPhoto(true);
    try {
      const newItems: Array<{ dataUrl: string }> = [];
      let currentSeq = todayPhotoCount + actPhotos.length;
      for (let i = 0; i < files.length; i++) {
        currentSeq += 1;
        const res = await compressImageFileClientSide(files[i], { photoNumberToday: currentSeq });
        newItems.push({ dataUrl: res.dataUrl });
      }
      setActPhotos((prev) => [...prev, ...newItems]);
      const isExtra = currentSeq > DAILY_PHOTO_STANDARD_LIMIT;
      onFeedback?.({
        type: 'ok',
        text: `Berhasil menambahkan ${files.length} foto.${
          isExtra ? ' (Mode kompresi ekstra aktif karena >16 foto hari ini)' : ''
        }`,
      });
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal memproses foto.' });
    } finally {
      setCompressingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRemovePhotoAt = (idx: number) => {
    setActPhotos((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmitActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actTitle.trim()) {
      onFeedback?.({ type: 'err', text: 'Judul / Nama Acara wajib diisi.' });
      return;
    }

    setSubmittingAct(true);
    const payload = {
      targetUserId: formTargetUserId || undefined,
      dateKey: actDateKey,
      activityKind: actKind,
      eventCategory: actKind === 'event' ? actCategory : '',
      customEventCategory: actCategory === 'Lainnya' ? actCustomCategory.trim() : '',
      title: actTitle.trim(),
      location: actLocation.trim(),
      eventScale: actScale,
      estimatedReach: Number(actEstimatedReach) || 0,
      status: actStatus,
      actualParticipants: Number(actActualParticipants) || 0,
      summary: actSummary.trim(),
      obstacles: actObstacles.trim(),
      suggestions: actSuggestions.trim(),
      notes: actNotes.trim(),
      photos: actPhotos,
    };

    try {
      if (!isOnline && !editingActivityId && enqueueOffline) {
        await enqueueOffline({
          kind: 'event_activity',
          label: `Kegiatan Event: ${actTitle.trim()} (${actDateKey})`,
          payload,
        });
        onFeedback?.({
          type: 'ok',
          text: 'Tersimpan dalam antrean offline. Akan disinkronkan otomatis saat kembali online.',
        });
        resetActivityForm();
        return;
      }

      if (editingActivityId) {
        await apiFetch(`/api/event/activities/${editingActivityId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onFeedback?.({ type: 'ok', text: 'Laporan kegiatan event berhasil diperbarui.' });
      } else {
        await apiFetch('/api/event/activities', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onFeedback?.({ type: 'ok', text: 'Laporan kegiatan event baru berhasil disimpan.' });
      }
      resetActivityForm();
      await loadDashboardData();
    } catch (err: any) {
      if (!editingActivityId && shouldTreatAsOfflineError(err) && enqueueOffline) {
        enqueueOffline({
          kind: 'event_activity',
          label: `Kegiatan Event: ${actTitle.trim()} (${actDateKey})`,
          payload,
        });
        onFeedback?.({
          type: 'ok',
          text: 'Koneksi bermasalah. Kegiatan event disimpan ke antrean offline.',
        });
        resetActivityForm();
      } else {
        console.error('[EventTeamWorkspacePanel] Gagal menyimpan kegiatan event:', {
          status: err?.status,
          code: err?.code,
          message: err?.message,
          details: err?.details,
        });
        const prefix = err?.status ? `Gagal (${err.status}): ` : '';
        onFeedback?.({
          type: 'err',
          text: `${prefix}${err?.message || 'Gagal menyimpan kegiatan event.'}`,
        });
      }
    } finally {
      setSubmittingAct(false);
    }
  };

  // Separate Delete Photo and Delete Data
  const handleDeleteOnlyPhoto = async (act: EventActivityRecord) => {
    if (!act.photos || act.photos.length === 0) {
      onFeedback?.({ type: 'err', text: 'Item ini tidak memiliki foto untuk dihapus.' });
      return;
    }
    const ok = window.confirm(
      `Hapus HANYA lampiran foto (${act.photos.length} foto) dari "${act.title}"? Data teks, skala, dan ringkasan acara akan tetap dipertahankan.`
    );
    if (!ok) return;

    try {
      await apiFetch(`/api/event/activities/${act.id}?mode=photo`, { method: 'DELETE' });
      onFeedback?.({ type: 'ok', text: 'Lampiran foto kegiatan berhasil dihapus dari penyimpanan.' });
      await loadDashboardData();
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal menghapus foto kegiatan.' });
    }
  };

  const handleDeleteEntireData = async (act: EventActivityRecord) => {
    const ok = window.confirm(
      `Hapus SELURUH data kegiatan "${act.title}" beserta file foto dari sistem? Tindakan ini tidak dapat dibatalkan.`
    );
    if (!ok) return;

    try {
      await apiFetch(`/api/event/activities/${act.id}?mode=data`, { method: 'DELETE' });
      onFeedback?.({ type: 'ok', text: 'Data kegiatan event berhasil dihapus seluruhnya.' });
      if (editingActivityId === act.id) resetActivityForm();
      await loadDashboardData();
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal menghapus data kegiatan event.' });
    }
  };

  // Questionnaire Template Actions
  const handleToggleQuestionActive = (qId: string) => {
    setEditableQuestions((prev) =>
      prev.map((q) => (q.id === qId ? { ...q, isActive: !q.isActive } : q))
    );
  };

  const handleUpdateQuestionText = (qId: string, text: string) => {
    setEditableQuestions((prev) =>
      prev.map((q) => (q.id === qId ? { ...q, question: text } : q))
    );
  };

  const handleResetQuestionsToDefault = () => {
    if (window.confirm('Kembalikan 10 pertanyaan ke standar Frozen Food CV. Pangan Berkah Sentosa?')) {
      setEditableQuestions([...DEFAULT_FROZEN_FOOD_QUESTIONS]);
    }
  };

  const handleSaveQuestionnaire = async () => {
    setSavingQuestions(true);
    try {
      await apiFetch('/api/event/questionnaire', {
        method: 'PUT',
        body: JSON.stringify({
          title: questionnaire.title,
          subtitle: questionnaire.subtitle || questionnaire.description || '',
          description: questionnaire.description || questionnaire.subtitle || '',
          questions: editableQuestions,
        }),
      });
      onFeedback?.({ type: 'ok', text: 'Template kuesioner frozen food berhasil diperbarui.' });
      await loadDashboardData();
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal menyimpan template kuesioner.' });
    } finally {
      setSavingQuestions(false);
    }
  };

  // Save Target Monthly
  const handleSaveMonthlyTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTarget(true);
    try {
      await apiFetch('/api/event/monthly-target', {
        method: 'PUT',
        body: JSON.stringify({
          monthKey: targetMonth,
          targetTotalEvents: Number(targetTotal) || 0,
          targetSmallCount: Number(targetSmall) || 0,
          targetMediumCount: Number(targetMed) || 0,
          targetLargeCount: Number(targetLrg) || 0,
          notes: targetNotes.trim(),
        }),
      });
      onFeedback?.({ type: 'ok', text: `Target bulanan untuk ${targetMonth} berhasil disimpan.` });
      await loadDashboardData();
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal menyimpan target bulanan.' });
    } finally {
      setSavingTarget(false);
    }
  };

  // Submit Announcement by Event Team (with Super Admin Approval default)
  const handleSubmitAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annContent.trim()) {
      onFeedback?.({ type: 'err', text: 'Judul dan isi pengumuman wajib diisi.' });
      return;
    }

    setSubmittingAnn(true);
    try {
      const mappedPriority =
        annPriority === 'urgent' ? 'Mendesak' : annPriority === 'important' ? 'Penting' : 'Normal';
      await apiFetch('/api/event/announcements', {
        method: 'POST',
        body: JSON.stringify({
          title: annTitle.trim(),
          content: annContent.trim(),
          priority: mappedPriority,
          activeFrom: annStartDate,
          activeUntil: annEndDate,
        }),
      });
      onFeedback?.({
        type: 'ok',
        text: 'Pengumuman event berhasil diajukan! Status awal: "Menunggu Persetujuan Super Admin".',
      });
      setAnnTitle('');
      setAnnContent('');
      await loadDashboardData();
    } catch (err: any) {
      onFeedback?.({ type: 'err', text: err?.message || 'Gagal mengajukan pengumuman event.' });
    } finally {
      setSubmittingAnn(false);
    }
  };

  // Copy Public Link
  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(surveyPublicUrl);
      onFeedback?.({ type: 'ok', text: 'Tautan kuesioner berhasil disalin ke papan klip!' });
    } catch {
      onFeedback?.({ type: 'err', text: 'Gagal menyalin tautan. Silakan salin manual.' });
    }
  };

  // Download QR Code
  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `QR_Kuesioner_Event_${selectedSessionCode}.png`;
    link.click();
    onFeedback?.({ type: 'ok', text: 'Gambar QR Code kuesioner berhasil diunduh.' });
  };

  // Print Table Stand Card (via hidden iframe, no popup required)
  const handlePrintStandCard = () => {
    const matched = activities.find((a) => a.sessionCode === selectedSessionCode);
    const eventName = matched ? matched.title : 'Acara Frozen Food';
    const loc = matched?.location ? `Lokasi: ${matched.location}` : '';

    printHtmlViaIframe(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Stand Meja Kuesioner - CV. Pangan Berkah Sentosa</title>
          <style>
            @page { size: A5 portrait; margin: 15mm; }
            body { font-family: 'Helvetica Neue', Arial, sans-serif; text-align: center; color: #1e293b; padding: 20px; }
            .badge { display: inline-block; background: #fff7ed; border: 1px solid #fdba74; color: #c2410c; padding: 4px 12px; border-radius: 999px; font-weight: bold; font-size: 12px; text-transform: uppercase; margin-bottom: 12px; }
            h1 { font-size: 22px; color: #0f172a; margin: 4px 0 10px 0; }
            h2 { font-size: 16px; color: #ea580c; margin: 0 0 15px 0; font-weight: normal; }
            .qr-box { border: 2px dashed #ea580c; padding: 18px; display: inline-block; border-radius: 20px; background: #fff; margin: 15px 0; }
            .qr-box img { width: 260px; height: 260px; display: block; }
            .instruction { font-size: 15px; font-weight: bold; color: #1e293b; margin: 14px 0 6px 0; }
            .subtext { font-size: 12px; color: #64748b; max-width: 320px; margin: 0 auto; line-height: 1.4; }
            .session-code { font-family: monospace; font-size: 14px; background: #f1f5f9; padding: 4px 10px; border-radius: 6px; display: inline-block; margin-top: 10px; }
            .footer { margin-top: 35px; font-size: 11px; color: #94a3b8; border-top: 1px solid #e2e8f0; padding-top: 10px; }
          </style>
        </head>
        <body>
          <div class="badge">CV. Pangan Berkah Sentosa</div>
          <h1>KUESIONER PENGUNJUNG</h1>
          <h2>${eventName}</h2>
          ${loc ? `<div style="font-size: 12px; color: #64748b; margin-bottom: 10px;">${loc}</div>` : ''}

          <div class="qr-box">
            <img src="${qrDataUrl}" alt="QR Code" />
          </div>

          <div class="instruction">Scan QR Code dengan Kamera Smartphone Anda</div>
          <div class="subtext">
            Bantu kami meningkatkan kualitas produk &amp; rasa frozen food dengan mengisi 10 pertanyaan singkat.
          </div>
          <div class="session-code">Kode Sesi: #${selectedSessionCode}</div>

          <div class="footer">
            CV. Pangan Berkah Sentosa &bull; Fresh &amp; Quality Frozen Food
          </div>
        </body>
      </html>
    `);
  };

  // Filtered questionnaire responses (session + submission source)
  const filteredResponses = useMemo(() => {
    return responses.filter((r) => {
      if (responseFilterSession !== 'ALL' && r.sessionCode !== responseFilterSession) {
        return false;
      }
      if (responseFilterSource !== 'ALL') {
        const src: SurveySubmissionSource = r.submissionSource || 'visitor_qr';
        if (src !== responseFilterSource) return false;
      }
      return true;
    });
  }, [responses, responseFilterSession, responseFilterSource]);

  const responseSourceCounts = useMemo(() => {
    let qr = 0;
    let eventTeam = 0;
    let spg = 0;
    for (const r of responses) {
      if (responseFilterSession !== 'ALL' && r.sessionCode !== responseFilterSession) continue;
      const src: SurveySubmissionSource = r.submissionSource || 'visitor_qr';
      if (src === 'event_team') eventTeam++;
      else if (src === 'spg') spg++;
      else qr++;
    }
    return { total: qr + eventTeam + spg, qr, eventTeam, spg };
  }, [responses, responseFilterSession]);

  // Helper to print HTML cleanly via hidden iframe (avoids window.open popup blocks)
  const printHtmlViaIframe = (htmlContent: string) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      onFeedback?.({ type: 'err', text: 'Gagal menyiapkan dokumen cetak.' });
      return;
    }
    doc.open();
    doc.write(htmlContent);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1500);
      }
    }, 350);
  };

  // Export Responses to Excel (.xlsx)
  const handleExportResponsesExcel = () => {
    if (filteredResponses.length === 0) {
      onFeedback?.({ type: 'err', text: 'Belum ada tanggapan kuesioner sesuai filter untuk diekspor.' });
      return;
    }

    const questions = questionnaire.questions;
    const rows = filteredResponses.map((r, i) => {
      const act = activities.find((a) => a.sessionCode === r.sessionCode);
      const srcLabel = getSurveySourceLabel(r.submissionSource);
      const staffName = r.submittedByName || r.userName || act?.userName || '-';
      const staffRole = r.submittedByCategory
        ? `${r.submittedByCategory}${r.submittedByRole ? ` (${r.submittedByRole})` : ''}`
        : r.submittedByRole || (r.submissionSource === 'visitor_qr' ? 'Pengunjung Mandiri' : '-');
      const obj: Record<string, any> = {
        No: i + 1,
        'Waktu Kirim': r.submittedAt.slice(0, 19).replace('T', ' '),
        Tanggal: r.dateKey,
        'Sumber Pengisian': srcLabel,
        'Diinput Oleh': staffName,
        'Peran / Kategori Petugas': staffRole,
        'Area / Wilayah': r.areaName || act?.areaName || '-',
        'Kode Sesi': r.sessionCode,
        'Nama Acara / Konteks': r.eventTitle,
        'Lokasi / Toko': r.locationContext || act?.location || '-',
        'Kategori Responden': r.respondentCategory || '-',
        'Nama Responden': r.respondentName,
        'No. WhatsApp': r.respondentPhone || '-',
      };
      questions.forEach((q) => {
        const header = `#${q.order} ${q.question.slice(0, 40)}`;
        obj[header] = r.answers[q.id] || '-';
      });
      return obj;
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Respon Kuesioner');
    const sourceTag = responseFilterSource === 'ALL' ? 'SEMUA' : responseFilterSource.toUpperCase();
    XLSX.writeFile(
      wb,
      `Kuesioner_FrozenFood_${responseFilterSession}_${sourceTag}_${new Date().toISOString().split('T')[0]}.xlsx`
    );
    onFeedback?.({
      type: 'ok',
      text: `Berhasil mengunduh ${filteredResponses.length} tanggapan kuesioner (.xlsx).`,
    });
  };

  // Export Responses to PDF / Print Report
  const handleExportResponsesPdf = () => {
    if (filteredResponses.length === 0) {
      onFeedback?.({ type: 'err', text: 'Belum ada tanggapan kuesioner sesuai filter untuk dicetak/PDF.' });
      return;
    }

    const esc = (s: unknown) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const activeQs = questionnaire.questions.filter((q) => q.isActive);
    const qrCnt = filteredResponses.filter((r) => (r.submissionSource || 'visitor_qr') === 'visitor_qr').length;
    const evCnt = filteredResponses.filter((r) => r.submissionSource === 'event_team').length;
    const spgCnt = filteredResponses.filter((r) => r.submissionSource === 'spg').length;

    const summaryRowsHtml = activeQs
      .filter((q) => q.type !== 'short_text')
      .map((q) => {
        const counts = new Map<string, number>();
        let answered = 0;
        for (const r of filteredResponses) {
          const v = r.answers[q.id];
          if (v) {
            answered++;
            counts.set(v, (counts.get(v) || 0) + 1);
          }
        }
        const topSummary = Array.from(counts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([opt, cnt]) => {
            const pct = answered > 0 ? Math.round((cnt / answered) * 100) : 0;
            return `${esc(opt)}: <strong>${cnt}</strong> (${pct}%)`;
          })
          .join(' &bull; ');
        return `<tr>
          <td style="font-weight:700;width:32px;text-align:center;">#${q.order}</td>
          <td style="width:42%;">${esc(q.question)}</td>
          <td>${topSummary || '-'}</td>
        </tr>`;
      })
      .join('');

    const detailRowsHtml = filteredResponses
      .map((r, idx) => {
        const act = activities.find((a) => a.sessionCode === r.sessionCode);
        const staffName = r.submittedByName || r.userName || act?.userName || '-';
        const areaName = r.areaName || act?.areaName || '-';
        const loc = r.locationContext || act?.location || '-';
        const src = getSurveySourceLabel(r.submissionSource);
        return `<tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td style="white-space:nowrap;">${esc(r.dateKey)}<br/><span style="color:#64748b;font-size:9px;">${esc(r.submittedAt.slice(11, 16))}</span></td>
          <td><strong>${esc(src)}</strong><br/><span style="color:#475569;font-size:9px;">${esc(staffName)}${areaName !== '-' ? ` · ${esc(areaName)}` : ''}</span></td>
          <td><span style="font-family:monospace;font-size:9px;">#${esc(r.sessionCode)}</span><br/>${esc(loc !== '-' ? loc : r.eventTitle)}</td>
          <td><strong>${esc(r.respondentName)}</strong>${r.respondentCategory ? `<br/><span style="color:#475569;font-size:9px;">${esc(r.respondentCategory)}</span>` : ''}${r.respondentPhone ? `<br/><span style="font-family:monospace;font-size:9px;">${esc(r.respondentPhone)}</span>` : ''}</td>
          <td>${esc(r.answers['q1'] || '-')}</td>
          <td>${esc(r.answers['q2'] || '-')}</td>
          <td>${esc(r.answers['q5'] || '-')}</td>
          <td>${esc(r.answers['q10'] || '-')}</td>
        </tr>`;
      })
      .join('');

    const html = `<!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Laporan Rekap Kuesioner Frozen Food - CV. Pangan Berkah Sentosa</title>
          <style>
            @page { size: A4 landscape; margin: 12mm; }
            body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 10px; line-height: 1.4; }
            .header { border-bottom: 2px solid #ea580c; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
            .brand { color: #ea580c; font-weight: 800; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; }
            h1 { margin: 2px 0; font-size: 16px; color: #0f172a; }
            .meta { color: #475569; font-size: 10px; text-align: right; }
            .stats { display: flex; gap: 10px; margin-bottom: 12px; }
            .stat-card { flex: 1; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 10px; background: #f8fafc; }
            .stat-label { font-size: 9px; color: #64748b; text-transform: uppercase; font-weight: 700; }
            .stat-val { font-size: 16px; font-weight: 800; color: #0f172a; margin-top: 2px; }
            h2 { font-size: 12px; margin: 12px 0 6px 0; color: #1e293b; border-left: 3px solid #ea580c; padding-left: 6px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
            th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; vertical-align: top; }
            th { background: #1e293b; color: #ffffff; font-size: 9px; text-transform: uppercase; }
            tr:nth-child(even) td { background: #f8fafc; }
          </style>
        </head>
        <body>
          <div class="header">
            <div>
              <div class="brand">CV. Pangan Berkah Sentosa</div>
              <h1>Rekap Terpadu Kuesioner Pengunjung Frozen Food</h1>
              <div style="color:#475569;">Filter Sesi: <strong>${esc(responseFilterSession)}</strong> &bull; Filter Sumber: <strong>${esc(responseFilterSource === 'ALL' ? 'Semua Sumber' : getSurveySourceLabel(responseFilterSource))}</strong></div>
            </div>
            <div class="meta">
              Dicetak oleh: <strong>${esc(currentUser.fullName)}</strong> (${esc(currentUser.role)})<br/>
              Tanggal Cetak: ${esc(new Date().toLocaleString('id-ID'))}
            </div>
          </div>

          <div class="stats">
            <div class="stat-card"><div class="stat-label">Total Responden</div><div class="stat-val">${filteredResponses.length}</div></div>
            <div class="stat-card"><div class="stat-label">Mandiri / QR Pengunjung</div><div class="stat-val">${qrCnt}</div></div>
            <div class="stat-card"><div class="stat-label">Diinput Tim Event</div><div class="stat-val">${evCnt}</div></div>
            <div class="stat-card"><div class="stat-label">Diinput SPG</div><div class="stat-val">${spgCnt}</div></div>
          </div>

          <h2>Ringkasan Distribusi Jawaban Pertanyaan Aktif</h2>
          <table>
            <thead>
              <tr><th>No</th><th>Pertanyaan</th><th>Ringkasan Jawaban Teratas</th></tr>
            </thead>
            <tbody>${summaryRowsHtml}</tbody>
          </table>

          <h2>Detail Seluruh Respon (${filteredResponses.length} Baris)</h2>
          <table>
            <thead>
              <tr>
                <th>No</th>
                <th>Waktu</th>
                <th>Sumber &amp; Petugas</th>
                <th>Sesi / Lokasi</th>
                <th>Responden</th>
                <th>Q1 (Rasa)</th>
                <th>Q2 (Tekstur)</th>
                <th>Q5 (Favorit)</th>
                <th>Q10 (Saran)</th>
              </tr>
            </thead>
            <tbody>${detailRowsHtml}</tbody>
          </table>
        </body>
      </html>`;

    printHtmlViaIframe(html);
  };

  // Realization stats against monthly target
  const stats = useMemo(() => {
    const currentMonthKey = targetMonth;
    const thisMonthActs = activities.filter((a) => a.dateKey.startsWith(currentMonthKey));
    const completedActs = thisMonthActs.filter((a) => a.status === 'completed');

    let smallReal = 0;
    let medReal = 0;
    let lrgReal = 0;
    let totalParticipants = 0;

    for (const a of completedActs) {
      if (a.eventScale === 'kecil') smallReal++;
      else if (a.eventScale === 'menengah') medReal++;
      else if (a.eventScale === 'besar') lrgReal++;
      totalParticipants += a.actualParticipants || a.estimatedReach || 0;
    }

    const targetTotalNum = monthlyTarget.targetTotalEvents || 10;
    const totalReal = completedActs.length;
    const totalPct = targetTotalNum > 0 ? Math.min(100, Math.round((totalReal / targetTotalNum) * 100)) : 0;

    return {
      totalReal,
      targetTotalNum,
      totalPct,
      smallReal,
      targetSmall: monthlyTarget.targetSmallCount || 0,
      medReal,
      targetMed: monthlyTarget.targetMediumCount || 0,
      lrgReal,
      targetLrg: monthlyTarget.targetLargeCount || 0,
      totalParticipants,
      thisMonthTotalActivities: thisMonthActs.length,
    };
  }, [activities, monthlyTarget, targetMonth]);

  const completedEventsList = useMemo(() => {
    return activities.filter((a) => a.status === 'completed');
  }, [activities]);

  // Breakdown per subordinate for Tab 4 (Target & Skala)
  const subordinateBreakdown = useMemo(() => {
    if (!subordinateOptions.length) return [];
    const currentMonthKey = targetMonth;
    const thisMonthActs = activities.filter((a) => a.dateKey.startsWith(currentMonthKey));

    return subordinateOptions.map((sub) => {
      const userActs = thisMonthActs.filter((a) => a.userId === sub.id);
      const userCompleted = userActs.filter((a) => a.status === 'completed');
      const small = userCompleted.filter((a) => a.eventScale === 'kecil').length;
      const med = userCompleted.filter((a) => a.eventScale === 'menengah').length;
      const lrg = userCompleted.filter((a) => a.eventScale === 'besar').length;
      const participants = userCompleted.reduce(
        (acc, a) => acc + (a.actualParticipants || a.estimatedReach || 0),
        0
      );
      const userSessionCodes = new Set(userActs.map((a) => a.sessionCode));
      const userResponsesCount = responses.filter(
        (r) =>
          Number(r.submittedByUserId) === sub.id ||
          (r.sessionCode !== 'GENERAL' &&
            r.sessionCode !== 'SPG-STORE' &&
            userSessionCodes.has(r.sessionCode))
      ).length;

      return {
        id: sub.id,
        name: sub.fullName,
        role: sub.role,
        employeeCategory: sub.employeeCategory,
        areaName: sub.areaName,
        totalPlanned: userActs.length,
        totalCompleted: userCompleted.length,
        small,
        med,
        lrg,
        participants,
        responsesCount: userResponsesCount,
      };
    });
  }, [subordinateOptions, activities, responses, targetMonth]);

  return (
    <div className="space-y-4">
      {/* Top Banner Card */}
      <div className="rounded-2xl border border-orange-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-100 text-orange-600 dark:bg-orange-950/80 dark:text-orange-400 font-bold text-base shadow-xs">
                🎪
              </span>
              <div>
                <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white leading-tight">
                  Modul Khusus Tim Event
                </h1>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  CV. Pangan Berkah Sentosa — Kegiatan Lapangan, Kuesioner Frozen Food, QR Code, dan Target Acara
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadDashboardData}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
          </div>
        </div>

        {/* Sub-tabs Navigation */}
        <div className="mt-4 flex flex-wrap gap-1 border-t border-slate-100 dark:border-slate-800 pt-3">
          {[
            { id: 'kegiatan', label: 'Laporan Kegiatan Harian', icon: Calendar },
            { id: 'kuesioner', label: 'Kuesioner Frozen Food & QR', icon: QrCode },
            { id: 'rekap', label: `Event Terlaksana (${completedEventsList.length})`, icon: CheckCircle2 },
            { id: 'target', label: 'Target Bulanan & Skala', icon: Target },
            { id: 'pengumuman', label: 'Pengumuman Tim Event', icon: Megaphone },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as EventSubTab)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-extrabold transition ${
                  isActive
                    ? 'bg-orange-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Superior & Scope Filter Toolbar (Tampil untuk Atasan / Admin / saat memiliki opsi bawahan/area) */}
      {(isSuperior || isSuperAdminOrAdmin || subordinateOptions.length > 0 || areaOptions.length > 0) && (
        <div className="rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-slate-900/80 p-3.5 sm:p-4 shadow-xs space-y-3">
          <div
            className={`flex flex-wrap items-center justify-between gap-2 ${
              showEventFilterBar
                ? 'border-b border-blue-100 dark:border-slate-800 pb-2.5'
                : ''
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-white text-xs font-bold shadow-xs shrink-0">
                👥
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white">
                    Cakupan &amp; Filter Pemantauan Tim Event ({currentUser.role})
                  </h3>
                  {(selectedSubordinateFilter !== 'ALL' ||
                    selectedAreaFilter !== 'ALL' ||
                    filterStartDate ||
                    filterEndDate ||
                    selectedKindFilter !== 'all' ||
                    selectedScaleFilter !== 'all' ||
                    selectedStatusFilter !== 'all') && (
                    <span className="inline-flex items-center rounded-md border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/50 px-2 py-0.5 text-[10px] font-extrabold text-orange-700 dark:text-orange-300 whitespace-nowrap">
                      Filter aktif
                    </span>
                  )}
                </div>
                {showEventFilterBar && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {viewerScope?.scopeDescription || 'Pantau kegiatan, event terlaksana, target bulanan, dan respon kuesioner bawahan di bawah wilayah Anda.'}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {(selectedSubordinateFilter !== 'ALL' ||
                selectedAreaFilter !== 'ALL' ||
                filterStartDate ||
                filterEndDate ||
                selectedKindFilter !== 'all' ||
                selectedScaleFilter !== 'all' ||
                selectedStatusFilter !== 'all') && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-bold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition shadow-2xs"
                >
                  <X className="h-3 w-3" />
                  <span>Reset Filter</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowEventFilterBar((prev) => !prev)}
                aria-expanded={showEventFilterBar}
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${
                  showEventFilterBar
                    ? 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-orange-400'
                    : 'border-orange-500 bg-orange-600 text-white hover:bg-orange-700 shadow-2xs'
                }`}
              >
                {showEventFilterBar ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5 shrink-0" />
                    <span>Sembunyikan Filter</span>
                    <ChevronUp className="h-3.5 w-3.5 shrink-0" />
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5 shrink-0" />
                    <span>Tampilkan Filter</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  </>
                )}
              </button>
            </div>
          </div>

          {showEventFilterBar && (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 pt-1">
            {/* Filter 1: Anggota Tim / Bawahan */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Petugas / Anggota Tim Event:
              </label>
              <select
                value={selectedSubordinateFilter}
                onChange={(e) => setSelectedSubordinateFilter(e.target.value)}
                className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
              >
                <option value="ALL">Semua Anggota Tim ({subordinateOptions.length} orang)</option>
                <option value="ME">Kegiatan Saya Sendiri ({currentUser.fullName})</option>
                {subordinateOptions.map((sub) => (
                  <option key={sub.id} value={String(sub.id)}>
                    {sub.fullName} ({sub.role}) {sub.areaName ? `— ${sub.areaName}` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Filter 2: Area / Wilayah */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Area / Wilayah:
              </label>
              <select
                value={selectedAreaFilter}
                onChange={(e) => setSelectedAreaFilter(e.target.value)}
                className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
              >
                <option value="ALL">Semua Area ({areaOptions.length})</option>
                {areaOptions.map((area) => (
                  <option key={area.id} value={String(area.id)}>
                    {area.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Filter 3: Rentang Tanggal Mulai */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Dari Tanggal:
              </label>
              <input
                type="date"
                value={filterStartDate}
                onChange={(e) => setFilterStartDate(e.target.value)}
                className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>

            {/* Filter 4: Rentang Tanggal Selesai */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Sampai Tanggal:
              </label>
              <input
                type="date"
                value={filterEndDate}
                onChange={(e) => setFilterEndDate(e.target.value)}
                className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>

            {/* Filter 5: Kategori Kegiatan */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Kategori Kegiatan:
              </label>
              <select
                value={selectedKindFilter}
                onChange={(e) => setSelectedKindFilter(e.target.value)}
                className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-medium"
              >
                <option value="all">Semua Kategori</option>
                <option value="event">🎪 Event (Aktivasi Acara)</option>
                <option value="prepare">📦 Prepare (Persiapan)</option>
                <option value="proposal">📄 Proposal (Pengajuan Izin)</option>
              </select>
            </div>

            {/* Filter 6: Skala Acara */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Skala Acara:
              </label>
              <select
                value={selectedScaleFilter}
                onChange={(e) => setSelectedScaleFilter(e.target.value)}
                className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-medium"
              >
                <option value="all">Semua Skala</option>
                <option value="kecil">Kecil (&lt;100 orang)</option>
                <option value="menengah">Menengah (100–500 orang)</option>
                <option value="besar">Besar (&gt;500 orang)</option>
              </select>
            </div>

            {/* Filter 7: Status Kegiatan */}
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Status Kegiatan:
              </label>
              <select
                value={selectedStatusFilter}
                onChange={(e) => setSelectedStatusFilter(e.target.value)}
                className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-medium"
              >
                <option value="all">Semua Status</option>
                <option value="planned">Direncanakan (Planned)</option>
                <option value="ongoing">Sedang Berlangsung (Ongoing)</option>
                <option value="completed">Telah Selesai (Completed)</option>
              </select>
            </div>
          </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: LAPORAN KEGIATAN HARIAN EVENT                                     */}
      {/* ========================================================================= */}
      {activeTab === 'kegiatan' && (
        <div className="space-y-4">
          {!canCreateActivity && !editingActivityId ? (
            <div className="rounded-2xl border border-blue-200 dark:border-blue-900/60 bg-white dark:bg-[#111827] p-4 flex items-start gap-3 shadow-xs">
              <Eye className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                <strong className="text-slate-900 dark:text-white">Mode Pemantauan Atasan ({currentUser.role}):</strong>{' '}
                Anda dapat memantau seluruh Laporan Kegiatan Harian Event, Event Terlaksana, progres Target Bulanan, dan rekap respon Kuesioner Frozen Food milik tim/bawahan di bawah cakupan Anda. Pembuatan laporan kegiatan tetap dilakukan oleh Tim Event atau Admin/Super Admin.
              </div>
            </div>
          ) : (
          <form
            onSubmit={handleSubmitActivity}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-orange-600" />
                  <span>{editingActivityId ? 'Edit Laporan Kegiatan Event' : 'Form Laporan Kegiatan Harian Event'}</span>
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Pilih kategori (Event, Prepare, atau Pengajuan Proposal) dan lengkapi detail kegiatan.
                </p>
              </div>
              {editingActivityId && (
                <button
                  type="button"
                  onClick={resetActivityForm}
                  className="rounded-lg px-2.5 py-1 text-xs font-bold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  Batal Edit
                </button>
              )}
            </div>

            {/* Pemilihan Petugas / Karyawan (khusus jika Super Admin / Admin mencatatkan kegiatan untuk anggota Tim Event) */}
            {isSuperAdminOrAdmin && subordinateOptions.length > 0 && (
              <div className="p-3 bg-blue-50/70 dark:bg-blue-950/40 rounded-xl border border-blue-200 dark:border-blue-900/60">
                <label className="block text-xs font-bold text-blue-950 dark:text-blue-200 mb-1">
                  Petugas / Pelapor Kegiatan Event:
                </label>
                <select
                  value={formTargetUserId ? String(formTargetUserId) : ''}
                  onChange={(e) => setFormTargetUserId(e.target.value ? Number(e.target.value) : null)}
                  className="w-full text-xs rounded-xl border border-blue-300 dark:border-blue-800 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-medium"
                >
                  <option value="">Saya Sendiri ({currentUser.fullName} — {currentUser.role})</option>
                  {subordinateOptions.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.fullName} ({s.role}) {s.areaName ? `— Area: ${s.areaName}` : ''}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-blue-700 dark:text-blue-300 mt-1">
                  Pilih anggota tim jika Anda sebagai Admin/Super Admin ingin mencatat kegiatan atas nama personel Tim Event.
                </p>
              </div>
            )}

            {/* 1. Kategori Kegiatan Harian (Event / Prepare / Pengajuan Proposal) */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Kategori Kegiatan Harian <span className="text-red-500">*</span>
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'event', label: '🎪 Event', desc: 'Pelaksanaan acara/aktivasi' },
                  { id: 'prepare', label: '📦 Prepare', desc: 'Persiapan stok, alat, booth' },
                  { id: 'proposal', label: '📄 Pengajuan Proposal', desc: 'Negosiasi / pengajuan izin' },
                ].map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => setActKind(k.id as EventDailyActivityKind)}
                    className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-center transition ${
                      actKind === k.id
                        ? 'border-orange-600 bg-orange-50 dark:bg-orange-950/50 text-orange-900 dark:text-orange-200 font-bold shadow-2xs ring-1 ring-orange-500'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:border-orange-300'
                    }`}
                  >
                    <span className="text-xs font-extrabold">{k.label}</span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{k.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Jenis Event Spesifik (hanya tampil jika actKind === 'event') */}
            {actKind === 'event' && (
              <div className="p-3.5 bg-orange-50/60 dark:bg-orange-950/30 rounded-xl border border-orange-200/80 dark:border-orange-900/40 space-y-2.5">
                <label className="block text-xs font-extrabold text-orange-900 dark:text-orange-200">
                  Jenis Acara Event Spesifik <span className="text-red-500">*</span>
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {EVENT_CATEGORY_OPTIONS.map((cat) => {
                    const isSel = actCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setActCategory(cat)}
                        className={`px-2.5 py-1.5 rounded-lg border text-left text-xs transition flex items-center justify-between ${
                          isSel
                            ? 'bg-orange-600 border-orange-600 text-white font-extrabold shadow-xs'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-orange-300'
                        }`}
                      >
                        <span className="truncate">{cat}</span>
                        {isSel && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                {actCategory === 'Lainnya' && (
                  <div className="mt-2">
                    <label className="block text-[11px] font-bold text-orange-900 dark:text-orange-200 mb-1">
                      Tuliskan Jenis Event Khusus:
                    </label>
                    <input
                      type="text"
                      value={actCustomCategory}
                      onChange={(e) => setActCustomCategory(e.target.value)}
                      placeholder="Contoh: Grebek Bazar Ramadhan / Pameran UMKM Mall"
                      maxLength={80}
                      className="w-full text-xs rounded-xl border border-orange-300 dark:border-orange-800 bg-white dark:bg-slate-900 p-2.5 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                    />
                  </div>
                )}
              </div>
            )}

            {/* 3. Detail Informasi Kegiatan */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Tanggal Kegiatan <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  value={actDateKey}
                  onChange={(e) => setActDateKey(e.target.value)}
                  required
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Skala Acara <span className="text-red-500">*</span>
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'kecil', label: 'Kecil', hint: '<100 org' },
                    { id: 'menengah', label: 'Menengah', hint: '100-500 org' },
                    { id: 'besar', label: 'Besar', hint: '>500 org' },
                  ].map((sc) => (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => setActScale(sc.id as EventScaleType)}
                      className={`p-1.5 rounded-lg border text-center text-xs transition ${
                        actScale === sc.id
                          ? 'bg-blue-600 border-blue-600 text-white font-bold'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400'
                      }`}
                    >
                      <div className="font-extrabold">{sc.label}</div>
                      <div className="text-[10px] opacity-80">{sc.hint}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Judul / Nama Acara <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={actTitle}
                  onChange={(e) => setActTitle(e.target.value)}
                  placeholder="Contoh: Sampling & Grebek Kantin SMA Negeri 1"
                  required
                  maxLength={150}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Lokasi / Titik Kegiatan
                </label>
                <input
                  type="text"
                  value={actLocation}
                  onChange={(e) => setActLocation(e.target.value)}
                  placeholder="Contoh: Lapangan Utama CFD Slamet Riyadi / Depan Booth 12"
                  maxLength={180}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Target Jangkauan / Pengunjung
                </label>
                <input
                  type="number"
                  min="0"
                  value={actEstimatedReach}
                  onChange={(e) => setActEstimatedReach(Math.max(0, parseInt(e.target.value) || 0))}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Status Pelaksanaan
                </label>
                <select
                  value={actStatus}
                  onChange={(e) => setActStatus(e.target.value as EventActivityStatus)}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                >
                  <option value="planned">Direncanakan (Planned)</option>
                  <option value="ongoing">Sedang Berlangsung (Ongoing)</option>
                  <option value="completed">Telah Selesai (Completed)</option>
                </select>
              </div>
            </div>

            {/* 4. Evaluasi & Rangkuman (jika Selesai) */}
            {actStatus === 'completed' && (
              <div className="p-3.5 bg-emerald-50/50 dark:bg-emerald-950/20 rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 space-y-3">
                <div className="text-xs font-extrabold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>Rangkuman &amp; Evaluasi Event yang Telah Selesai</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-emerald-950 dark:text-emerald-200 mb-1">
                      Jumlah Pengunjung / Responden Riil:
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={actActualParticipants}
                      onChange={(e) => setActActualParticipants(Math.max(0, parseInt(e.target.value) || 0))}
                      placeholder="Contoh: 180"
                      className="w-full text-xs rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 p-2 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-emerald-950 dark:text-emerald-200 mb-1">
                      Rangkuman Jalannya Acara:
                    </label>
                    <input
                      type="text"
                      value={actSummary}
                      onChange={(e) => setActSummary(e.target.value)}
                      placeholder="Antusiasme ramai, icip-icip habis 3 pack..."
                      maxLength={300}
                      className="w-full text-xs rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 p-2 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-emerald-950 dark:text-emerald-200 mb-1">
                      Kendala di Lapangan:
                    </label>
                    <input
                      type="text"
                      value={actObstacles}
                      onChange={(e) => setActObstacles(e.target.value)}
                      placeholder="Listrik sempat padam 10 menit..."
                      maxLength={300}
                      className="w-full text-xs rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 p-2 text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-emerald-950 dark:text-emerald-200 mb-1">
                      Rekomendasi / Saran Perbaikan:
                    </label>
                    <input
                      type="text"
                      value={actSuggestions}
                      onChange={(e) => setActSuggestions(e.target.value)}
                      placeholder="Bawa kompor cadangan dan banner lebih besar..."
                      maxLength={300}
                      className="w-full text-xs rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 p-2 text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Catatan Tambahan
              </label>
              <textarea
                rows={2}
                value={actNotes}
                onChange={(e) => setActNotes(e.target.value)}
                placeholder="Catatan tim event, nomor kontak PIC lokasi, atau kebutuhan tambahan..."
                maxLength={400}
                className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>

            {/* 5. Lampiran Dokumentasi Foto (dengan kompresi bertingkat) */}
            <div className="space-y-2 border-t border-slate-100 dark:border-slate-800 pt-3">
              <div className="flex items-center justify-between">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Foto Dokumentasi ({actPhotos.length}/8)
                  </label>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Kompresi foto bertingkat otomatis (~35–60 KB) agar hemat kuota penyimpanan.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={actPhotos.length >= 8 || compressingPhoto}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-xl bg-orange-50 dark:bg-orange-950/50 border border-orange-200 dark:border-orange-900 px-3 py-1.5 text-xs font-bold text-orange-700 dark:text-orange-300 hover:bg-orange-100 transition disabled:opacity-50"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>{compressingPhoto ? 'Memproses...' : '+ Ambil / Pilih Foto'}</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  multiple
                  onChange={handlePhotoFilesSelected}
                  className="hidden"
                />
              </div>

              {actPhotos.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  {actPhotos.map((ph, idx) => {
                    const src = ph.photoUrl || ph.dataUrl || '';
                    return (
                      <div
                        key={idx}
                        className="relative rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-100 dark:bg-slate-800 aspect-video group"
                      >
                        <img
                          src={src}
                          alt={`Dokumentasi ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemovePhotoAt(idx)}
                          className="absolute top-1 right-1 h-6 w-6 rounded-full bg-red-600/90 text-white flex items-center justify-center hover:bg-red-700 transition shadow-xs text-xs"
                          title="Hapus foto ini"
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              {editingActivityId && (
                <button
                  type="button"
                  onClick={resetActivityForm}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  Batal
                </button>
              )}
              <button
                type="submit"
                disabled={submittingAct}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 active:bg-orange-800 text-white font-bold text-xs shadow-sm transition disabled:opacity-50"
              >
                {submittingAct ? (
                  <span className="inline-block animate-spin h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>{editingActivityId ? 'Simpan Perubahan Kegiatan' : 'Simpan Laporan Kegiatan'}</span>
              </button>
            </div>
          </form>
          )}

          {/* List of Today & Recent Activities */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
              <Layers className="h-4 w-4 text-orange-600" />
              <span>Daftar Laporan Kegiatan Tim Event ({activities.length})</span>
            </h3>

            {activities.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-500 dark:text-slate-400">
                Belum ada laporan kegiatan event yang tercatat. Silakan isi form di atas.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {activities.map((act) => {
                  const hasPhotos = act.photos && act.photos.length > 0;
                  return (
                    <div key={act.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            {(act.userName || act.areaName) && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950/80 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                                👤 {act.userName || 'Karyawan'} {act.areaName ? `· 📍 Area ${act.areaName}` : ''}
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wide bg-orange-100 text-orange-700 dark:bg-orange-950/80 dark:text-orange-300">
                              {act.activityKind === 'event'
                                ? `🎪 ${act.eventCategory === 'Lainnya' ? act.customEventCategory || 'Lainnya' : act.eventCategory}`
                                : act.activityKind === 'prepare'
                                ? '📦 Prepare'
                                : '📄 Proposal'}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                act.eventScale === 'besar'
                                  ? 'bg-purple-100 text-purple-700 dark:bg-purple-950/80 dark:text-purple-300'
                                  : act.eventScale === 'menengah'
                                  ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/80 dark:text-blue-300'
                                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              Skala {act.eventScale}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                act.status === 'completed'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300'
                                  : act.status === 'ongoing'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300'
                                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {act.status === 'completed' ? 'Selesai' : act.status === 'ongoing' ? 'Berlangsung' : 'Rencana'}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500">
                              #{act.sessionCode}
                            </span>
                          </div>
                          <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                            {act.title}
                          </h4>
                          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            <span>📅 {act.dateKey}</span>
                            {act.location && <span>📍 {act.location}</span>}
                            <span>🎯 Target: {act.estimatedReach}</span>
                            {act.status === 'completed' && (
                              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                ✓ Realisasi: {act.actualParticipants}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Separate Actions: Edit, Hapus Foto, Hapus Data */}
                        {canEditOrDelete(act) ? (
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleEditActivity(act)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-xs font-bold text-slate-700 dark:text-slate-200"
                            >
                              Edit
                            </button>

                            {/* Tombol Khusus "Hapus Foto" (Hanya muncul jika ada foto) */}
                            {hasPhotos && (
                              <button
                                type="button"
                                onClick={() => handleDeleteOnlyPhoto(act)}
                                className="px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 text-xs font-bold text-amber-800 dark:text-amber-300 transition"
                                title="Hapus HANYA lampiran foto, pertahankan data kegiatan"
                              >
                                Hapus Foto ({act.photos.length})
                              </button>
                            )}

                            {/* Tombol Khusus "Hapus Data" */}
                            <button
                              type="button"
                              onClick={() => handleDeleteEntireData(act)}
                              className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 hover:bg-red-100 text-xs font-bold text-red-700 dark:text-red-300 transition"
                              title="Hapus seluruh data kegiatan event ini beserta foto"
                            >
                              Hapus Data
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-medium text-slate-400 italic">
                            Mode Pantau
                          </span>
                        )}
                      </div>

                      {/* Photo Thumbnails */}
                      {hasPhotos && (
                        <div className="flex items-center gap-2 overflow-x-auto py-1">
                          {act.photos.map((ph, idx) => (
                            <img
                              key={idx}
                              src={ph.photoUrl}
                              alt=""
                              onClick={() =>
                                onOpenPhoto?.({
                                  url: ph.photoUrl,
                                  title: act.title,
                                  subtitle: `${act.dateKey} · ${act.location}`,
                                })
                              }
                              className="h-14 w-20 object-cover rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer hover:opacity-90 shrink-0"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: KUESIONER FROZEN FOOD & QR CODE                                    */}
      {/* ========================================================================= */}
      {activeTab === 'kuesioner' && (
        <div className="space-y-4">
          {/* QR Code Stand Generator Card */}
          <div className="rounded-2xl border border-orange-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-6 shadow-xs">
            <div className="flex flex-col lg:flex-row items-center gap-6">
              {/* QR Preview Box */}
              <div className="flex flex-col items-center bg-orange-50/50 dark:bg-slate-900 p-4 rounded-2xl border border-orange-200 dark:border-slate-800 shrink-0 text-center">
                <div className="bg-white p-3 rounded-xl shadow-xs border border-slate-200 dark:border-slate-700">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="QR Code Kuesioner"
                      className="w-48 h-48 object-contain cursor-pointer hover:scale-102 transition"
                      onClick={() => setIsQrModalOpen(true)}
                      title="Klik untuk memperbesar QR di layar"
                    />
                  ) : (
                    <div className="w-48 h-48 flex items-center justify-center text-xs text-slate-400">
                      Membuat QR...
                    </div>
                  )}
                </div>
                <span className="text-[11px] font-mono font-bold text-orange-700 dark:text-orange-300 mt-2">
                  Sesi: #{selectedSessionCode}
                </span>
                <span className="text-[10px] text-slate-400">Klik QR untuk perbesar layar</span>
              </div>

              {/* QR Controls & Actions */}
              <div className="flex-1 min-w-0 space-y-3 w-full">
                <div>
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-orange-600 dark:text-orange-400">
                    Generator Kuesioner Pengunjung
                  </span>
                  <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                    QR Code Stand Meja &amp; Tautan Online Kuesioner
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Pengunjung dapat memindai QR code ini di booth acara untuk langsung mengisi 10 pertanyaan feedback frozen food melalui ponsel mereka tanpa perlu login.
                  </p>
                </div>

                {/* Session selector */}
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Hubungkan ke Acara / Sesi Kuesioner:
                  </label>
                  <select
                    value={selectedSessionCode}
                    onChange={(e) => setSelectedSessionCode(e.target.value)}
                    className="w-full sm:w-auto min-w-[260px] text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-medium focus:outline-none focus:ring-2 focus:ring-orange-500"
                  >
                    <option value="GENERAL">Kuesioner Umum / Booth Rutin (#GENERAL)</option>
                    {activities.map((act) => (
                      <option key={act.id} value={act.sessionCode}>
                        {act.title} ({act.dateKey}) — #{act.sessionCode}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Public Link Display */}
                <div className="p-2.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between gap-2 overflow-hidden">
                  <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
                    {surveyPublicUrl}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 text-slate-700 dark:text-slate-200 text-xs font-bold"
                      title="Salin Tautan"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <a
                      href={surveyPublicUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 text-slate-700 dark:text-slate-200 text-xs font-bold"
                      title="Buka Kuesioner di Tab Baru"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>

                {/* Print, Download & Assisted Input buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsQrModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs shadow-xs transition"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    <span>Perbesar di Layar Tablet / HP</span>
                  </button>
                  {(canCreateActivity || isSuperior) && (
                    <button
                      type="button"
                      onClick={() => setShowAssistedForm((prev) => !prev)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl font-bold text-xs shadow-xs transition ${
                        showAssistedForm
                          ? 'bg-blue-950 text-white ring-2 ring-blue-400'
                          : 'bg-blue-900 hover:bg-blue-950 text-white'
                      }`}
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>
                        {showAssistedForm
                          ? 'Tutup Form Mewakili Responden'
                          : 'Input Mewakili Responden (Tim Event)'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDownloadQr}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-800 dark:text-slate-200 font-bold text-xs transition"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Unduh Gambar QR (.png)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintStandCard}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-800 dark:text-slate-200 font-bold text-xs transition"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>Cetak Stand Meja / Banner</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Assisted Input Panel (Mewakili Responden oleh Tim Event) */}
          {showAssistedForm && (
            <AssistedSurveyInputPanel
              currentUser={currentUser}
              mode="event_team"
              activities={activities}
              initialSessionCode={selectedSessionCode}
              questionnaireOverride={questionnaire}
              isOnline={isOnline}
              enqueueOffline={enqueueOffline}
              onSubmitted={loadDashboardData}
              onFeedback={onFeedback}
              onClose={() => setShowAssistedForm(false)}
            />
          )}

          {/* Modal Enlarge QR */}
          {isQrModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
              <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 max-w-sm w-full text-center shadow-2xl border border-orange-300 dark:border-slate-700 relative">
                <button
                  type="button"
                  onClick={() => setIsQrModalOpen(false)}
                  className="absolute top-4 right-4 h-8 w-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center font-bold hover:bg-slate-200"
                >
                  ✕
                </button>
                <div className="text-[11px] font-bold text-orange-600 dark:text-orange-400 uppercase tracking-wider mb-1">
                  CV. Pangan Berkah Sentosa
                </div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white mb-3">
                  Scan Kuesioner Frozen Food
                </h3>
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-inner inline-block my-2">
                  <img src={qrDataUrl} alt="QR Code" className="w-64 h-64 mx-auto" />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">
                  Arahkan kamera smartphone pengunjung ke QR Code ini untuk membuka kuesioner rasa &amp; kemasan.
                </p>
                <div className="mt-4 flex gap-2 justify-center">
                  <button
                    type="button"
                    onClick={handlePrintStandCard}
                    className="px-4 py-2 rounded-xl bg-orange-600 text-white font-bold text-xs"
                  >
                    Cetak Stand Meja
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsQrModalOpen(false)}
                    className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold text-xs"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Template 10 Pertanyaan Frozen Food Manager */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <Sliders className="h-4 w-4 text-orange-600" />
                  <span>Pengaturan 10 Pertanyaan Bawaan Frozen Food</span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Ubah redaksi, aktif/nonaktifkan pertanyaan, atau reset ke pertanyaan standar frozen food.
                </p>
              </div>

              <div className="flex items-center gap-2">
                {canManageQuestionnaire ? (
                  <>
                    <button
                      type="button"
                      onClick={handleResetQuestionsToDefault}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 text-xs font-bold text-slate-700 dark:text-slate-300"
                    >
                      Reset Standar
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveQuestionnaire}
                      disabled={savingQuestions}
                      className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs"
                    >
                      {savingQuestions ? 'Menyimpan...' : 'Simpan Template'}
                    </button>
                  </>
                ) : (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    Mode Pantau (Read-Only)
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-3">
              {editableQuestions.map((q) => (
                <div
                  key={q.id}
                  className={`p-3.5 rounded-xl border transition ${
                    q.isActive
                      ? 'bg-slate-50/60 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800'
                      : 'bg-slate-100/40 dark:bg-slate-900/20 border-slate-200/50 opacity-60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-orange-100 text-orange-700 dark:bg-orange-950/80 dark:text-orange-300 text-[11px] font-bold flex items-center justify-center shrink-0">
                        {q.order}
                      </span>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {q.type === 'rating_scale'
                          ? 'Skala Rating (1–5)'
                          : q.type === 'single_choice'
                          ? 'Pilihan Ganda'
                          : 'Isian Singkat / Saran'}
                      </span>
                    </div>

                    <label className={`flex items-center gap-2 text-xs font-bold ${canManageQuestionnaire ? 'cursor-pointer' : 'opacity-70 cursor-default'}`}>
                      <input
                        type="checkbox"
                        checked={q.isActive}
                        disabled={!canManageQuestionnaire}
                        onChange={() => canManageQuestionnaire && handleToggleQuestionActive(q.id)}
                        className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                      />
                      <span className={q.isActive ? 'text-emerald-600' : 'text-slate-400'}>
                        {q.isActive ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </label>
                  </div>

                  <input
                    type="text"
                    value={q.question}
                    readOnly={!canManageQuestionnaire}
                    onChange={(e) => canManageQuestionnaire && handleUpdateQuestionText(q.id, e.target.value)}
                    className={`w-full text-xs rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-slate-900 dark:text-white font-medium ${
                      canManageQuestionnaire ? 'bg-white dark:bg-slate-900' : 'bg-slate-100 dark:bg-slate-800/70'
                    }`}
                  />

                  {q.options.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1 text-[11px] text-slate-600 dark:text-slate-400">
                      {q.options.map((opt, i) => (
                        <span
                          key={i}
                          className="px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px]"
                        >
                          {opt}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Rekap Respon Pengunjung Terpadu (QR Mandiri + Tim Event + SPG) */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600 shrink-0" />
                  <span>Data Rekap Terpadu Respon Kuesioner ({filteredResponses.length} / {responses.length})</span>
                </h3>
                {!questionnaireRecapCollapsed && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Menghimpun otomatis tanggapan dari QR mandiri pengunjung, input mewakili oleh Tim Event, maupun input mewakili oleh SPG.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!questionnaireRecapCollapsed && (
                  <>
                    <select
                      value={responseFilterSession}
                      onChange={(e) => setResponseFilterSession(e.target.value)}
                      className="text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-slate-800 dark:text-slate-200 font-medium"
                    >
                      <option value="ALL">Semua Sesi ({responses.length})</option>
                      <option value="GENERAL">Booth Rutin (#GENERAL)</option>
                      <option value="SPG-STORE">Kuesioner Toko SPG (#SPG-STORE)</option>
                      {activities.map((a) => (
                        <option key={a.id} value={a.sessionCode}>
                          #{a.sessionCode} — {a.title}
                        </option>
                      ))}
                    </select>

                    <select
                      value={responseFilterSource}
                      onChange={(e) =>
                        setResponseFilterSource(e.target.value as 'ALL' | SurveySubmissionSource)
                      }
                      className="text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-slate-800 dark:text-slate-200 font-medium"
                    >
                      <option value="ALL">Semua Sumber ({responseSourceCounts.total})</option>
                      <option value="visitor_qr">QR Mandiri ({responseSourceCounts.qr})</option>
                      <option value="event_team">Diinput Tim Event ({responseSourceCounts.eventTeam})</option>
                      <option value="spg">Diinput SPG ({responseSourceCounts.spg})</option>
                    </select>

                    <button
                      type="button"
                      onClick={handleExportResponsesExcel}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs transition"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      <span>Excel (.xlsx)</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportResponsesPdf}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs shadow-xs transition"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>Cetak / PDF</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setQuestionnaireRecapCollapsed((prev) => !prev)}
                  aria-expanded={!questionnaireRecapCollapsed}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 dark:hover:text-amber-300 whitespace-nowrap shrink-0 transition cursor-pointer"
                >
                  <span>{questionnaireRecapCollapsed ? 'Buka' : 'Tutup'}</span>
                  {questionnaireRecapCollapsed ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronUp className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {!questionnaireRecapCollapsed && (
            <>
            {/* Source Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => setResponseFilterSource('ALL')}
                className={`rounded-xl border p-2.5 text-left transition ${
                  responseFilterSource === 'ALL'
                    ? 'border-orange-500 bg-orange-50/70 dark:bg-orange-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 hover:border-slate-300'
                }`}
              >
                <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                  Total Terkumpul
                </div>
                <div className="text-base font-extrabold text-slate-900 dark:text-white">
                  {responseSourceCounts.total}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setResponseFilterSource('visitor_qr')}
                className={`rounded-xl border p-2.5 text-left transition ${
                  responseFilterSource === 'visitor_qr'
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 hover:border-slate-300'
                }`}
              >
                <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
                  Mandiri / QR
                </div>
                <div className="text-base font-extrabold text-emerald-800 dark:text-emerald-300">
                  {responseSourceCounts.qr}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setResponseFilterSource('event_team')}
                className={`rounded-xl border p-2.5 text-left transition ${
                  responseFilterSource === 'event_team'
                    ? 'border-orange-500 bg-orange-50/70 dark:bg-orange-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 hover:border-slate-300'
                }`}
              >
                <div className="text-[10px] font-bold uppercase text-orange-700 dark:text-orange-400">
                  Diinput Tim Event
                </div>
                <div className="text-base font-extrabold text-orange-800 dark:text-orange-300">
                  {responseSourceCounts.eventTeam}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setResponseFilterSource('spg')}
                className={`rounded-xl border p-2.5 text-left transition ${
                  responseFilterSource === 'spg'
                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 hover:border-slate-300'
                }`}
              >
                <div className="text-[10px] font-bold uppercase text-blue-700 dark:text-blue-400">
                  Diinput SPG
                </div>
                <div className="text-base font-extrabold text-blue-800 dark:text-blue-300">
                  {responseSourceCounts.spg}
                </div>
              </button>
            </div>

            {filteredResponses.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-400">
                Belum ada tanggapan kuesioner sesuai filter aktif. Bagikan QR Code atau gunakan tombol "Input Mewakili Responden" di atas!
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="p-3">Waktu</th>
                      <th className="p-3">Sumber</th>
                      <th className="p-3">Sesi / Lokasi</th>
                      <th className="p-3">Petugas / Area</th>
                      <th className="p-3">Responden</th>
                      <th className="p-3">WhatsApp</th>
                      <th className="p-3">Rasa (Q1)</th>
                      <th className="p-3">Tekstur (Q2)</th>
                      <th className="p-3">Favorit (Q5)</th>
                      <th className="p-3">Saran (Q10)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                    {filteredResponses.map((r) => {
                      const act = activities.find((a) => a.sessionCode === r.sessionCode);
                      const staffName = r.submittedByName || r.userName || act?.userName;
                      const areaName = r.areaName || act?.areaName;
                      const loc = r.locationContext || act?.location || '';
                      const src: SurveySubmissionSource = r.submissionSource || 'visitor_qr';
                      const srcBadgeClass =
                        src === 'spg'
                          ? 'bg-blue-100 text-blue-900 dark:bg-blue-950/70 dark:text-blue-200 border border-blue-200 dark:border-blue-800'
                          : src === 'event_team'
                          ? 'bg-orange-100 text-orange-900 dark:bg-orange-950/70 dark:text-orange-200 border border-orange-200 dark:border-orange-800'
                          : 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800';
                      return (
                        <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="p-3 whitespace-nowrap text-[11px] text-slate-500 font-mono">
                            {r.submittedAt.slice(0, 16).replace('T', ' ')}
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-extrabold ${srcBadgeClass}`}>
                              {getSurveySourceLabel(src)}
                            </span>
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold mr-1">
                              #{r.sessionCode}
                            </span>
                            <span className="truncate max-w-[140px] inline-block align-middle font-medium">
                              {loc || r.eventTitle}
                            </span>
                          </td>
                          <td className="p-3 whitespace-nowrap text-xs">
                            {staffName || areaName ? (
                              <div>
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {staffName || '-'}
                                </span>
                                {areaName && (
                                  <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                                    Area {areaName}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <div className="font-semibold">{r.respondentName}</div>
                            {r.respondentCategory && (
                              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                {r.respondentCategory}
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-[11px] font-mono text-slate-500 whitespace-nowrap">
                            {r.respondentPhone || '-'}
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300 font-bold text-[11px]">
                              {r.answers['q1'] || '-'}
                            </span>
                          </td>
                          <td className="p-3 whitespace-nowrap text-[11px]">{r.answers['q2'] || '-'}</td>
                          <td className="p-3 whitespace-nowrap text-[11px]">{r.answers['q5'] || '-'}</td>
                          <td className="p-3 text-[11px] text-slate-600 dark:text-slate-400 max-w-xs truncate">
                            {r.answers['q10'] || '-'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            </>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: REKAP EVENT YANG TELAH DILAKSANAKAN                                */}
      {/* ========================================================================= */}
      {activeTab === 'rekap' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>Log &amp; Rekap Event yang Telah Dilaksanakan</span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Rangkuman jalannya acara, evaluasi kendala, saran perbaikan, respon kuesioner, dan galeri foto.
                </p>
              </div>
            </div>

            {completedEventsList.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-400">
                Belum ada event berstatus "Telah Selesai". Ubah status kegiatan ke "Telah Selesai" di tab Laporan Kegiatan Harian.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4">
                {completedEventsList.map((evt) => {
                  const eventResponses = responses.filter((r) => r.sessionCode === evt.sessionCode);
                  return (
                    <div
                      key={evt.id}
                      className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/60 bg-white dark:bg-slate-900 p-4 sm:p-5 shadow-xs space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            {(evt.userName || evt.areaName) && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950/80 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                                👤 {evt.userName || 'Karyawan'} {evt.areaName ? `· 📍 Area ${evt.areaName}` : ''}
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300">
                              ✓ Selesai
                            </span>
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-950/80 dark:text-blue-300">
                              Skala {evt.eventScale}
                            </span>
                            <span className="text-[11px] font-mono font-bold text-slate-500">
                              #{evt.sessionCode}
                            </span>
                          </div>
                          <h4 className="text-base font-extrabold text-slate-900 dark:text-white">
                            {evt.title}
                          </h4>
                          <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-3 mt-0.5">
                            <span>📅 {evt.dateKey}</span>
                            <span>📍 {evt.location || 'Lokasi tidak disebutkan'}</span>
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              👥 {evt.actualParticipants} Peserta / Pengunjung
                            </span>
                            <span className="font-semibold text-orange-600 dark:text-orange-400">
                              📋 {eventResponses.length} Responden Kuesioner
                            </span>
                          </div>
                        </div>

                        {/* Separate Actions */}
                        {canEditOrDelete(evt) ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleEditActivity(evt)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                            >
                              Edit
                            </button>
                            {evt.photos.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteOnlyPhoto(evt)}
                                className="px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-xs font-bold text-amber-800 dark:text-amber-300"
                              >
                                Hapus Foto
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteEntireData(evt)}
                              className="px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs font-bold text-red-700 dark:text-red-300"
                            >
                              Hapus Data
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-medium text-slate-400 italic">
                            Mode Pantau
                          </span>
                        )}
                      </div>

                      {/* Evaluations & Insights */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 text-xs">
                        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                            Rangkuman Acara
                          </span>
                          <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                            {evt.summary || '-'}
                          </p>
                        </div>
                        <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/40">
                          <span className="text-[10px] font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wider block mb-1">
                            Kendala di Lapangan
                          </span>
                          <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                            {evt.obstacles || '-'}
                          </p>
                        </div>
                        <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/40">
                          <span className="text-[10px] font-bold text-blue-800 dark:text-blue-300 uppercase tracking-wider block mb-1">
                            Rekomendasi / Solusi
                          </span>
                          <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                            {evt.suggestions || '-'}
                          </p>
                        </div>
                      </div>

                      {/* Photo Gallery */}
                      {evt.photos.length > 0 && (
                        <div>
                          <span className="text-[11px] font-bold text-slate-500 mb-1.5 block">
                            Galeri Foto Dokumentasi ({evt.photos.length} foto):
                          </span>
                          <div className="flex items-center gap-2 overflow-x-auto py-1">
                            {evt.photos.map((ph, idx) => (
                              <img
                                key={idx}
                                src={ph.photoUrl}
                                alt=""
                                onClick={() =>
                                  onOpenPhoto?.({
                                    url: ph.photoUrl,
                                    title: evt.title,
                                    subtitle: `${evt.dateKey} · ${evt.location}`,
                                  })
                                }
                                className="h-16 w-24 object-cover rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer hover:opacity-90 shrink-0"
                              />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: TARGET KEGIATAN BULANAN & SKALA ACARA                              */}
      {/* ========================================================================= */}
      {activeTab === 'target' && (
        <div className="space-y-4">
          {/* Target Progress Overview Cards */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-orange-600 dark:text-orange-400">
                  Pemantauan Capaian
                </span>
                <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                  Target &amp; Realisasi Kegiatan Event ({targetMonth})
                </h3>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="month"
                  value={targetMonth}
                  onChange={(e) => setTargetMonth(e.target.value)}
                  className="text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-slate-900 dark:text-white font-bold"
                />
              </div>
            </div>

            {/* Overall Progress Bar */}
            <div className="p-4 rounded-xl bg-orange-50/60 dark:bg-orange-950/30 border border-orange-200/80 dark:border-orange-900/50 space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="font-extrabold text-orange-950 dark:text-orange-200">
                  Total Realisasi Kegiatan Event
                </span>
                <span className="font-extrabold text-orange-700 dark:text-orange-300 text-sm">
                  {stats.totalReal} / {stats.targetTotalNum} Kegiatan ({stats.totalPct}%)
                </span>
              </div>
              <div className="h-3 w-full bg-orange-200/60 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-orange-500 to-amber-500 transition-all duration-500 rounded-full"
                  style={{ width: `${stats.totalPct}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 pt-1">
                <span>Total Peserta/Pengunjung Riil: <strong>{stats.totalParticipants} orang</strong></span>
                <span>Kegiatan Terjadwal Bulan Ini: <strong>{stats.thisMonthTotalActivities}</strong></span>
              </div>
            </div>

            {/* Scale Breakdown Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Skala Kecil */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase text-slate-500">
                  Skala Kecil (&lt;100 org)
                </div>
                <div className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {stats.smallReal} <span className="text-xs font-normal text-slate-500">/ target {stats.targetSmall}</span>
                </div>
                <div className="h-2 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-500 rounded-full"
                    style={{
                      width: `${stats.targetSmall > 0 ? Math.min(100, (stats.smallReal / stats.targetSmall) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>

              {/* Skala Menengah */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase text-blue-600 dark:text-blue-400">
                  Skala Menengah (100–500 org)
                </div>
                <div className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {stats.medReal} <span className="text-xs font-normal text-slate-500">/ target {stats.targetMed}</span>
                </div>
                <div className="h-2 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full"
                    style={{
                      width: `${stats.targetMed > 0 ? Math.min(100, (stats.medReal / stats.targetMed) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>

              {/* Skala Besar */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase text-purple-600 dark:text-purple-400">
                  Skala Besar (&gt;500 org)
                </div>
                <div className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {stats.lrgReal} <span className="text-xs font-normal text-slate-500">/ target {stats.targetLrg}</span>
                </div>
                <div className="h-2 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-purple-600 rounded-full"
                    style={{
                      width: `${stats.targetLrg > 0 ? Math.min(100, (stats.lrgReal / stats.targetLrg) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Rekap Capaian per Anggota Tim Event (khusus Atasan / Admin) */}
            {(isSuperior || isSuperAdminOrAdmin) && subordinateBreakdown.length > 0 && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Users className="h-4 w-4 text-blue-600 shrink-0" />
                      <span>Rincian Realisasi per Anggota Tim Event ({subordinateBreakdown.length} Personel)</span>
                    </h4>
                    {!subordinateBreakdownCollapsed && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Perbandingan jumlah event terlaksana, skala acara, peserta, dan kuesioner yang dihimpun masing-masing personel.
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSubordinateBreakdownCollapsed((prev) => !prev)}
                    aria-expanded={!subordinateBreakdownCollapsed}
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-orange-400 hover:text-orange-700 dark:hover:text-amber-300 whitespace-nowrap shrink-0 transition cursor-pointer"
                  >
                    <span>{subordinateBreakdownCollapsed ? 'Buka' : 'Tutup'}</span>
                    {subordinateBreakdownCollapsed ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronUp className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                {!subordinateBreakdownCollapsed && (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase">
                      <tr>
                        <th className="p-3">Nama Anggota</th>
                        <th className="p-3">Area Kerja</th>
                        <th className="p-3 text-center">Event Selesai</th>
                        <th className="p-3 text-center">Kecil / Menengah / Besar</th>
                        <th className="p-3 text-center">Total Peserta</th>
                        <th className="p-3 text-center">Kuesioner</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                      {subordinateBreakdown.map((sub) => (
                        <tr key={sub.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="p-3 font-semibold">
                            <div>{sub.name}</div>
                            <span className="text-[10px] text-slate-400 font-normal">{sub.role}</span>
                          </td>
                          <td className="p-3 text-slate-600 dark:text-slate-400">
                            {sub.areaName || '-'}
                          </td>
                          <td className="p-3 text-center font-bold text-emerald-600 dark:text-emerald-400">
                            {sub.totalCompleted} <span className="text-[10px] text-slate-400 font-normal">/ {sub.totalPlanned} direncanakan</span>
                          </td>
                          <td className="p-3 text-center font-mono text-[11px]">
                            <span className="text-slate-600 dark:text-slate-400">{sub.small}</span> /{' '}
                            <span className="text-blue-600 dark:text-blue-400 font-bold">{sub.med}</span> /{' '}
                            <span className="text-purple-600 dark:text-purple-400 font-bold">{sub.lrg}</span>
                          </td>
                          <td className="p-3 text-center font-bold">
                            {sub.participants.toLocaleString('id-ID')} org
                          </td>
                          <td className="p-3 text-center">
                            <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 dark:bg-orange-950/80 dark:text-orange-300 font-bold text-[11px]">
                              {sub.responsesCount} masukan
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                )}
              </div>
            )}
          </div>

          {/* Form Setting Target Bulanan */}
          {canManageTarget && (
          <form
            onSubmit={handleSaveMonthlyTarget}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs space-y-4"
          >
            <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <Target className="h-4 w-4 text-orange-600" />
                <span>Pengaturan Target Kegiatan Bulan {targetMonth}</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Tentukan target kuota kegiatan event berdasarkan skala untuk memandu pencapaian tim.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Target Total Event
                </label>
                <input
                  type="number"
                  min="1"
                  value={targetTotal}
                  onChange={(e) => setTargetTotal(Math.max(1, parseInt(e.target.value) || 0))}
                  required
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Target Skala Kecil (&lt;100)
                </label>
                <input
                  type="number"
                  min="0"
                  value={targetSmall}
                  onChange={(e) => setTargetSmall(Math.max(0, parseInt(e.target.value) || 0))}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Target Skala Menengah (100–500)
                </label>
                <input
                  type="number"
                  min="0"
                  value={targetMed}
                  onChange={(e) => setTargetMed(Math.max(0, parseInt(e.target.value) || 0))}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Target Skala Besar (&gt;500)
                </label>
                <input
                  type="number"
                  min="0"
                  value={targetLrg}
                  onChange={(e) => setTargetLrg(Math.max(0, parseInt(e.target.value) || 0))}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Catatan / Strategi Target
              </label>
              <textarea
                rows={2}
                value={targetNotes}
                onChange={(e) => setTargetNotes(e.target.value)}
                placeholder="Fokus pada grebek CFD dan sampling sekolah menjelang akhir tahun..."
                maxLength={400}
                className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingTarget}
                className="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs shadow-xs transition"
              >
                {savingTarget ? 'Menyimpan...' : 'Simpan Target Bulanan'}
              </button>
            </div>
          </form>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 5: PENGUMUMAN TIM EVENT DENGAN APPROVAL SUPER ADMIN                    */}
      {/* ========================================================================= */}
      {activeTab === 'pengumuman' && (
        <div className="space-y-4">
          {/* Information Notice */}
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex items-start gap-3">
            <span className="text-xl">ℹ️</span>
            <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              <strong>Aturan Pengumuman Tim Event:</strong> Pengumuman yang diajukan oleh Tim Event otomatis berstatus{' '}
              <span className="font-extrabold text-amber-800 dark:text-amber-300 underline">
                "Menunggu Persetujuan Super Admin"
              </span>{' '}
              saat pertama kali dibuat, dan baru akan tampil di beranda aplikasi setelah disetujui Super Admin.
            </div>
          </div>

          {/* Submission Form (hanya untuk Tim Event & Admin/Super Admin) */}
          {canSubmitAnnouncement && (
          <form
            onSubmit={handleSubmitAnnouncement}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs space-y-4"
          >
            <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <Megaphone className="h-4 w-4 text-orange-600" />
                <span>Ajukan Pengumuman Tim Event</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Kirim instruksi atau informasi penting untuk diverifikasi oleh Super Admin.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Judul Pengumuman <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={annTitle}
                  onChange={(e) => setAnnTitle(e.target.value)}
                  placeholder="Contoh: Jadwal Pelaksanaan CFD dan Briefing Grebek Pasar"
                  required
                  maxLength={180}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Tingkat Prioritas
                </label>
                <select
                  value={annPriority}
                  onChange={(e) => setAnnPriority(e.target.value as any)}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-medium"
                >
                  <option value="normal">Normal (Biasa)</option>
                  <option value="important">Penting (Important)</option>
                  <option value="urgent">Mendesak (Urgent)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Mulai Tayang
                </label>
                <input
                  type="date"
                  value={annStartDate}
                  onChange={(e) => setAnnStartDate(e.target.value)}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Selesai Tayang
                </label>
                <input
                  type="date"
                  value={annEndDate}
                  onChange={(e) => setAnnEndDate(e.target.value)}
                  className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Isi Pengumuman / Instruksi Lapangan <span className="text-red-500">*</span>
              </label>
              <textarea
                rows={4}
                value={annContent}
                onChange={(e) => setAnnContent(e.target.value)}
                placeholder="Tuliskan detail jadwal, pakaian seragam, pembagian tugas sampling, dan perlengkapan banner yang wajib dibawa..."
                required
                maxLength={2000}
                className="w-full text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 text-slate-900 dark:text-white leading-relaxed"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submittingAnn}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs shadow-xs transition"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{submittingAnn ? 'Mengirim...' : 'Ajukan ke Super Admin'}</span>
              </button>
            </div>
          </form>
          )}

          {/* List of Submitted Announcements & Approval Status */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 sm:p-5 shadow-xs space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Megaphone className="h-4 w-4 text-orange-600" />
              <span>Daftar Pengumuman Tim Event ({announcements.length})</span>
            </h3>

            {announcements.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-400">
                Belum ada pengumuman yang diajukan.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {announcements.map((ann) => {
                  const status = ann.approvalStatus || 'approved';
                  return (
                    <div key={ann.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {status === 'pending' && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                              🟡 Menunggu Persetujuan Super Admin
                            </span>
                          )}
                          {status === 'approved' && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
                              🟢 Disetujui (Aktif)
                            </span>
                          )}
                          {status === 'rejected' && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-red-100 text-red-800 dark:bg-red-950/80 dark:text-red-300 border border-red-300 dark:border-red-800">
                              🔴 Ditolak
                            </span>
                          )}
                          <span className="text-[10px] font-bold text-slate-400 uppercase">
                            {ann.priority}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-400">
                          {ann.startDate || ann.activeFrom || ''} s/d {ann.endDate || ann.activeUntil || ''}
                        </span>
                      </div>

                      <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                        {ann.title}
                      </h4>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                        {ann.content}
                      </p>

                      {status === 'rejected' && (ann.rejectionReason || ann.approvalNote) && (
                        <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-300 font-medium">
                          <strong>Alasan Penolakan:</strong> {ann.rejectionReason || ann.approvalNote}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
