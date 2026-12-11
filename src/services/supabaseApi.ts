import { getSupabaseClient } from './supabaseClient';
import { ApiError } from '../utils/apiError';
import { getJakartaDateKey, uploadDataUrlToStorage, resolveStorageUrl, normalizePhone } from './supabaseHelpers';

// Helper to authenticate user session from token
async function verifySessionUser(token: string | null) {
  if (!token) return null;
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('app_verify_session', { p_token: token });
  if (error || !data) return null;
  return data as any;
}

export async function handleSupabaseApiRequest<T>(
  url: string,
  options: RequestInit = {},
  authToken: string | null = null
): Promise<T> {
  const supabase = getSupabaseClient();
  const method = (options.method || 'GET').toUpperCase();
  let bodyObj: any = null;
  if (options.body) {
    try {
      bodyObj = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
    } catch {
      bodyObj = null;
    }
  }

  const urlObj = new URL(url, 'http://localhost');
  const pathname = urlObj.pathname;
  const searchParams = urlObj.searchParams;

  // 1. AUTH ROUTES
  if (pathname === '/api/auth/bootstrap-status' && method === 'GET') {
    const { data, error } = await supabase.rpc('app_bootstrap_status');
    if (error) throw new ApiError(error.message, 400);
    return data as T;
  }

  if (pathname === '/api/auth/bootstrap-admin' && method === 'POST') {
    const { fullName, phone, password } = bodyObj || {};
    const { data, error } = await supabase.rpc('app_bootstrap_admin', {
      p_full_name: fullName,
      p_phone: phone,
      p_password: password,
    });
    if (error) throw new ApiError(error.message, 400);
    return data as T;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const { phone, password } = bodyObj || {};
    const { data, error } = await supabase.rpc('app_login', {
      p_phone: phone,
      p_password: password,
    });
    if (error) throw new ApiError(error.message, 401);
    return data as T;
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Sesi berakhir atau tidak terautentikasi.', 401);
    return { user } as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    if (authToken) {
      await supabase.rpc('app_logout', { p_token: authToken });
    }
    return { ok: true } as T;
  }

  // 2. BRANDING / LOGO
  if (pathname === '/api/branding/logo' && method === 'GET') {
    const { data } = await supabase.from('app_settings').select('key, value').in('key', ['company_logo_filename', 'company_logo_updated_at']);
    const map = new Map((data || []).map((r: any) => [r.key, r.value]));
    const filename = map.get('company_logo_filename') || '';
    const stamp = map.get('company_logo_updated_at') || '';
    if (filename) {
      const logoUrl = resolveStorageUrl(`branding/${filename}`);
      return { hasCustomLogo: true, logoUrl: `${logoUrl}?v=${stamp}` } as T;
    }
    return { hasCustomLogo: false, logoUrl: null } as T;
  }

  if (pathname === '/api/admin/branding/logo' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { dataUrl } = bodyObj || {};
    const storagePath = await uploadDataUrlToStorage(dataUrl, 'branding');
    const filename = storagePath.replace('branding/', '');
    const stamp = String(Date.now());

    await supabase.from('app_settings').upsert([
      { key: 'company_logo_filename', value: filename },
      { key: 'company_logo_updated_at', value: stamp },
    ]);
    const logoUrl = resolveStorageUrl(storagePath);
    return { hasCustomLogo: true, logoUrl: `${logoUrl}?v=${stamp}` } as T;
  }

  if (pathname === '/api/admin/branding/logo' && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    await supabase.from('app_settings').upsert([
      { key: 'company_logo_filename', value: '' },
      { key: 'company_logo_updated_at', value: '' },
    ]);
    return { hasCustomLogo: false, logoUrl: null } as T;
  }

  // 3. GPS PING
  if (pathname === '/api/gps/ping' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { lat, lng, accuracy, statusLabel } = bodyObj || {};
    const nowIso = new Date().toISOString();
    const updatePayload: any = {
      last_lat: Number(lat),
      last_lng: Number(lng),
      last_accuracy: accuracy !== undefined && accuracy !== null ? Number(accuracy) : null,
      last_gps_at: nowIso,
    };
    if (statusLabel) updatePayload.last_status_label = String(statusLabel).slice(0, 100);

    await supabase.from('users').update(updatePayload).eq('id', user.id);
    return { ok: true, syncedAt: nowIso } as T;
  }

  // 4. ATTENDANCE & MY-TODAY
  if (pathname === '/api/attendance/my-today' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const todayKey = getJakartaDateKey();

    const [visitsRes, salesRes, dailyRes, salesRepRes, colRes, absRes, invRes, prodRes] = await Promise.all([
      supabase.from('attendance_visits').select('*').eq('user_id', user.id).eq('date_key', todayKey).order('captured_at', { ascending: false }),
      supabase.from('sales_reports').select('*').eq('user_id', user.id).eq('date_key', todayKey).order('reported_at', { ascending: false }),
      supabase.from('daily_reports').select('*').eq('user_id', user.id).eq('date_key', todayKey).order('reported_at', { ascending: false }),
      supabase.from('sales_rep_reports').select('*').eq('user_id', user.id).eq('date_key', todayKey).order('reported_at', { ascending: false }),
      supabase.from('collection_reports').select('*').eq('user_id', user.id).eq('date_key', todayKey).order('visited_at', { ascending: false }),
      supabase.from('absence_reports').select('*').eq('user_id', user.id).or(`date_key.eq.${todayKey},and(start_date.lte.${todayKey},end_date.gte.${todayKey})`).order('submitted_at', { ascending: false }),
      supabase.from('invoices').select('*'),
      supabase.from('products').select('*'),
    ]);

    const visits = (visitsRes.data || []).map((v: any) => ({
      id: v.id,
      recordType: v.record_type,
      dateKey: v.date_key,
      clientName: v.client_name,
      visitStatus: v.visit_status,
      notes: v.notes,
      lat: v.lat,
      lng: v.lng,
      accuracy: v.accuracy,
      photoFilename: v.photo_filename,
      photoUrl: resolveStorageUrl(v.photo_filename),
      areaId: v.area_id,
      areaName: v.area_name,
      capturedAt: v.captured_at,
    }));

    const sales = (salesRes.data || []).map((s: any) => ({
      id: s.id,
      productId: s.product_id,
      productSku: s.product_sku,
      productName: s.product_name,
      productCategory: s.product_category,
      productUnit: s.product_unit,
      quantity: s.quantity,
      orderUnit: s.order_unit || '',
      orderQty: s.order_qty ?? null,
      unitPrice: s.unit_price,
      appliedUnitPrice: s.applied_unit_price,
      totalAmount: s.total_amount,
      clientName: s.client_name,
      notes: s.notes,
      reportedAt: s.reported_at,
      transactionType: s.transaction_type,
    }));

    const totalQty = sales.reduce((sum: number, s: any) => sum + Number(s.quantity || 0), 0);
    const totalAmount = sales.reduce((sum: number, s: any) => sum + Number(s.total_amount || 0), 0);

    const collectionSummary = {
      count: (colRes.data || []).length,
      totalCollected: (colRes.data || []).reduce((sum: number, c: any) => sum + Number(c.collected_amount || 0), 0),
      totalRemaining: (colRes.data || []).reduce((sum: number, c: any) => sum + Number(c.remaining_amount || 0), 0),
    };

    return {
      dateKey: todayKey,
      visits,
      sales,
      dailyReports: dailyRes.data || [],
      salesRepReports: salesRepRes.data || [],
      collectionReports: colRes.data || [],
      absenceReports: absRes.data || [],
      salesSummary: { totalQty, totalAmount, totalWeightGrams: 0, totalWeightKg: 0, totalWeightTons: 0, sellIn: { amount: 0, qty: 0 }, sellOut: { amount: 0, qty: 0 } },
      collectionSummary,
      targets: { specificTargets: [] },
    } as T;
  }

  if (pathname === '/api/attendance/record' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { recordType, clientName, visitStatus, notes, lat, lng, accuracy, photoBase64, capturedAt } = bodyObj || {};
    const filename = await uploadDataUrlToStorage(photoBase64, 'visit-photos');
    const capturedIso = capturedAt ? new Date(capturedAt).toISOString() : new Date().toISOString();
    const dateKey = getJakartaDateKey(capturedIso);

    const { data, error } = await supabase.from('attendance_visits').insert({
      user_id: user.id,
      record_type: recordType,
      date_key: dateKey,
      client_name: clientName || 'Kunjungan',
      visit_status: visitStatus || 'Selesai',
      notes: notes || '',
      lat: Number(lat),
      lng: Number(lng),
      accuracy: accuracy ? Number(accuracy) : null,
      photo_filename: filename,
      area_id: user.areaId,
      area_name: user.areaName || '',
      sub_area_id: user.subAreaId,
      sub_area_name: user.subAreaName || '',
      captured_at: capturedIso,
    }).select().single();

    if (error) throw new ApiError(error.message, 400);

    await supabase.from('users').update({
      last_lat: Number(lat),
      last_lng: Number(lng),
      last_accuracy: accuracy ? Number(accuracy) : null,
      last_gps_at: capturedIso,
      last_status_label: visitStatus || recordType,
    }).eq('id', user.id);

    return { record: { ...data, photoUrl: resolveStorageUrl(data.photo_filename) } } as T;
  }

  // 5. PRODUCTS
  if (pathname === '/api/products' && method === 'GET') {
    const { data, error } = await supabase.from('products').select('*').order('name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return {
      products: (data || []).map((p: any) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        unit: p.unit,
        unitPrice: p.unit_price,
        packsPerCarton: p.packs_per_carton,
        gramasiGrams: p.gramasi_grams,
        isActive: p.is_active,
      })),
    } as T;
  }

  if (pathname === '/api/products' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { sku, name, category, unit, unitPrice, packsPerCarton, gramasiGrams } = bodyObj || {};
    const { data, error } = await supabase.from('products').insert({
      sku: String(sku).trim().toUpperCase(),
      name: String(name).trim(),
      category: category || 'Umum',
      unit: unit || 'pcs',
      unit_price: Number(unitPrice),
      packs_per_carton: packsPerCarton ? Number(packsPerCarton) : null,
      gramasi_grams: gramasiGrams ? Number(gramasiGrams) : null,
      is_active: true,
    }).select().single();
    if (error) throw new ApiError(error.message, error.code === '23505' ? 409 : 400);
    return { product: data } as T;
  }

  // 6. AREAS & SUB AREAS
  if (pathname === '/api/areas' && method === 'GET') {
    const { data, error } = await supabase.from('areas').select('*').order('name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return {
      areas: (data || []).map((a: any) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        description: a.description,
        isActive: a.is_active,
        userCount: 0,
        customerCount: 0,
        subAreaCount: 0,
      })),
    } as T;
  }

  if (pathname === '/api/sub-areas' && method === 'GET') {
    const { data, error } = await supabase.from('sub_areas').select('*, areas(code, name)').order('name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return {
      subAreas: (data || []).map((sa: any) => ({
        id: sa.id,
        areaId: sa.area_id,
        areaCode: sa.areas?.code || '',
        areaName: sa.areas?.name || '',
        code: sa.code,
        name: sa.name,
        description: sa.description,
        isActive: sa.is_active,
      })),
    } as T;
  }

  // 7. CUSTOMERS
  if (pathname === '/api/customers' && method === 'GET') {
    const { data, error } = await supabase.from('customers').select('*, areas(name), sub_areas(name)').order('name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return {
      customers: (data || []).map((c: any) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        phone: c.phone,
        address: c.address,
        areaId: c.area_id,
        areaName: c.areas?.name || null,
        subAreaId: c.sub_area_id,
        subAreaName: c.sub_areas?.name || null,
        isActive: c.is_active,
      })),
    } as T;
  }

  if (pathname === '/api/sales-rep/customers' && method === 'GET') {
    const { data, error } = await supabase.from('customers').select('*, areas(name), sub_areas(name)').eq('is_active', true).order('name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return { customers: data || [] } as T;
  }

  // 8. USERS (ADMIN)
  if (pathname === '/api/admin/users' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { data, error } = await supabase.from('users').select('id, full_name, phone, email_alias, role, employee_category, leader_id, area_id, sub_area_id, is_active, created_at, areas(name), sub_areas(name)').order('full_name', { ascending: true });
    if (error) throw new ApiError(error.message, 400);
    return {
      users: (data || []).map((u: any) => ({
        id: u.id,
        fullName: u.full_name,
        phone: u.phone,
        emailAlias: u.email_alias,
        role: u.role,
        employeeCategory: u.employee_category,
        leaderId: u.leader_id,
        areaId: u.area_id,
        areaName: u.areas?.name || null,
        subAreaId: u.sub_area_id,
        subAreaName: u.sub_areas?.name || null,
        isActive: u.is_active,
      })),
    } as T;
  }

  if (pathname === '/api/admin/users' && method === 'POST') {
    const { fullName, phone, password, role, employeeCategory, leaderId, areaId, subAreaId } = bodyObj || {};
    const { data, error } = await supabase.rpc('app_create_user', {
      p_session_token: authToken,
      p_full_name: fullName,
      p_phone: phone,
      p_password: password,
      p_role: role,
      p_employee_category: employeeCategory,
      p_leader_id: leaderId ? Number(leaderId) : null,
      p_area_id: areaId ? Number(areaId) : null,
      p_sub_area_id: subAreaId ? Number(subAreaId) : null,
    });
    if (error) throw new ApiError(error.message, 400);
    return data as T;
  }

  if (pathname.startsWith('/api/admin/users/') && method === 'PUT') {
    const targetUserId = Number(pathname.split('/').pop());
    const { fullName, phone, password, role, employeeCategory, leaderId, areaId, subAreaId, isActive } = bodyObj || {};
    const { data, error } = await supabase.rpc('app_update_user', {
      p_session_token: authToken,
      p_target_user_id: targetUserId,
      p_full_name: fullName,
      p_phone: phone,
      p_password: password,
      p_role: role,
      p_employee_category: employeeCategory,
      p_leader_id: leaderId ? Number(leaderId) : null,
      p_clear_leader: leaderId === null,
      p_area_id: areaId ? Number(areaId) : null,
      p_clear_area: areaId === null,
      p_sub_area_id: subAreaId ? Number(subAreaId) : null,
      p_clear_sub_area: subAreaId === null,
      p_is_active: isActive,
    });
    if (error) throw new ApiError(error.message, 400);
    return data as T;
  }

  // 9. ANNOUNCEMENTS
  if (pathname === '/api/announcements' && method === 'GET') {
    const { data, error } = await supabase.from('announcements').select('*, users(full_name)').eq('is_active', true).order('is_pinned', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw new ApiError(error.message, 400);
    return {
      announcements: (data || []).map((a: any) => ({
        id: a.id,
        title: a.title,
        content: a.content,
        priority: a.priority,
        isPinned: a.is_pinned,
        isActive: a.is_active,
        authorName: a.users?.full_name || 'Super Admin',
        createdAt: a.created_at,
      })),
    } as T;
  }

  if (pathname === '/api/admin/announcements' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { data, error } = await supabase.from('announcements').select('*, users(full_name)').order('is_pinned', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw new ApiError(error.message, 400);
    return {
      announcements: (data || []).map((a: any) => ({
        id: a.id,
        title: a.title,
        content: a.content,
        priority: a.priority,
        isPinned: a.is_pinned,
        isActive: a.is_active,
        authorName: a.users?.full_name || 'Super Admin',
        createdAt: a.created_at,
      })),
    } as T;
  }

  if (pathname === '/api/admin/announcements' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { title, content, priority, isPinned } = bodyObj || {};
    if (!title || !content) throw new ApiError('Judul dan isi pengumuman wajib diisi.', 400);
    const { data, error } = await supabase.from('announcements').insert({
      title: String(title).trim(),
      content: String(content).trim(),
      priority: priority || 'Normal',
      is_pinned: Boolean(isPinned),
      is_active: true,
      created_by: user.id,
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { announcement: data } as T;
  }

  if (pathname.startsWith('/api/admin/announcements/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const annId = Number(pathname.split('/').pop());
    const { title, content, priority, isPinned, isActive } = bodyObj || {};
    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (title !== undefined) updatePayload.title = String(title).trim();
    if (content !== undefined) updatePayload.content = String(content).trim();
    if (priority !== undefined) updatePayload.priority = priority;
    if (isPinned !== undefined) updatePayload.is_pinned = Boolean(isPinned);
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase.from('announcements').update(updatePayload).eq('id', annId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { announcement: data } as T;
  }

  if (pathname.startsWith('/api/admin/announcements/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const annId = Number(pathname.split('/').pop());
    const { error } = await supabase.from('announcements').delete().eq('id', annId);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  // 10. ADMIN MONITORING & SETTINGS-TARGETS FALLBACK
  if (pathname === '/api/admin/monitoring' && method === 'GET') {
    const { data: usersData } = await supabase.from('users').select('id, full_name, role, employee_category, area_id, sub_area_id, last_lat, last_lng, last_accuracy, last_gps_at, last_status_label, areas(name), sub_areas(name)');
    const { data: areasData } = await supabase.from('areas').select('*');
    const { data: subAreasData } = await supabase.from('sub_areas').select('*');
    return {
      scopeDescription: 'Cakupan Seluruh Wilayah',
      summary: {
        checkedInToday: 0,
        totalFieldUsers: (usersData || []).length,
        completedVisits: 0,
        totalSalesQty: 0,
        totalSalesAmount: 0,
        totalDailyReports: 0,
        totalSalesRepReports: 0,
        totalPoAmount: 0,
        totalWeightGrams: 0,
        totalWeightKg: 0,
        totalWeightTons: 0,
        sellIn: { amount: 0, qty: 0 },
        sellOut: { amount: 0, qty: 0 },
        globalTarget: { targetAmount: 0, teamActualAmount: 0, pct: 0, isAchieved: false },
      },
      livePins: [],
      employeeSummary: [],
      records: [],
      dailyReports: [],
      salesRepReports: [],
      collectionReports: [],
      absenceReports: [],
      salesRows: [],
      scopeAreas: areasData || [],
      scopeSubAreas: subAreasData || [],
      scopeUsers: usersData || [],
      scopeLeaders: [],
      areaSummary: [],
      storeSummary: [],
    } as T;
  }

  if (pathname === '/api/admin/settings-targets' && method === 'GET') {
    const { data: settingsData } = await supabase.from('app_settings').select('*');
    const settingsMap = new Map((settingsData || []).map((s: any) => [s.key, s.value]));
    return {
      settings: {
        allowPriceAdjustment: settingsMap.get('allow_price_adjustment') === 'true',
        globalTargetPeriod: settingsMap.get('global_target_period') || 'bulanan',
        globalTargetAmount: Number(settingsMap.get('global_target_amount') || 0),
        globalTargetQty: Number(settingsMap.get('global_target_qty') || 0),
        globalTargetTons: Number(settingsMap.get('global_target_tons') || 0),
        closingReminderDays: 5,
      },
      closingStatus: { isClosingWindow: false, daysRemaining: 15 },
      employeeTargets: [],
      categories: ['Umum'],
    } as T;
  }

  // 11. INVOICES (GET, POST, PUT, DELETE)
  if (pathname === '/api/invoices' && method === 'GET') {
    const { data, error } = await supabase.from('invoices').select('*, customers(name)').order('created_at', { ascending: false });
    if (error) throw new ApiError(error.message, 400);
    return {
      invoices: (data || []).map((inv: any) => ({
        id: inv.id,
        customerId: inv.customer_id,
        customerName: inv.customers?.name || '',
        invoiceNumber: inv.invoice_number,
        totalAmount: inv.total_amount,
        paidAmount: inv.paid_amount,
        remainingAmount: inv.remaining_amount,
        dueDate: inv.due_date,
        status: inv.status,
        notes: inv.notes,
        createdAt: inv.created_at,
      })),
    } as T;
  }

  if (pathname === '/api/invoices' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { customerId, invoiceNumber, totalAmount, dueDate, notes } = bodyObj || {};
    const total = Number(totalAmount || 0);
    const { data, error } = await supabase.from('invoices').insert({
      customer_id: Number(customerId),
      invoice_number: String(invoiceNumber).trim(),
      total_amount: total,
      paid_amount: 0,
      remaining_amount: total,
      due_date: dueDate || '',
      status: 'Belum Lunas',
      notes: notes || '',
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { invoice: data } as T;
  }

  if (pathname.startsWith('/api/invoices/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const invId = Number(pathname.split('/').pop());
    const { totalAmount, paidAmount, dueDate, status, notes } = bodyObj || {};
    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (totalAmount !== undefined) updatePayload.total_amount = Number(totalAmount);
    if (paidAmount !== undefined) updatePayload.paid_amount = Number(paidAmount);
    if (totalAmount !== undefined || paidAmount !== undefined) {
      const { data: cur } = await supabase.from('invoices').select('total_amount, paid_amount').eq('id', invId).single();
      const tot = totalAmount !== undefined ? Number(totalAmount) : (cur?.total_amount || 0);
      const paid = paidAmount !== undefined ? Number(paidAmount) : (cur?.paid_amount || 0);
      const rem = Math.max(0, tot - paid);
      updatePayload.remaining_amount = rem;
      updatePayload.status = rem === 0 ? 'Lunas' : (paid > 0 ? 'Sebagian' : 'Belum Lunas');
    }
    if (dueDate !== undefined) updatePayload.due_date = dueDate;
    if (status !== undefined) updatePayload.status = status;
    if (notes !== undefined) updatePayload.notes = notes;

    const { data, error } = await supabase.from('invoices').update(updatePayload).eq('id', invId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { invoice: data } as T;
  }

  if (pathname.startsWith('/api/invoices/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const invId = Number(pathname.split('/').pop());
    const { error } = await supabase.from('invoices').delete().eq('id', invId);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  // 12. CUSTOMERS (POST, PUT)
  if (pathname === '/api/customers' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { code, name, phone, address, areaId, subAreaId } = bodyObj || {};
    const { data, error } = await supabase.from('customers').insert({
      code: String(code || '').trim().toUpperCase() || `CUST-${Date.now()}`,
      name: String(name || '').trim(),
      phone: phone || '',
      address: address || '',
      area_id: areaId ? Number(areaId) : null,
      sub_area_id: subAreaId ? Number(subAreaId) : null,
      is_active: true,
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { customer: data } as T;
  }

  if (pathname.startsWith('/api/customers/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const custId = Number(pathname.split('/').pop());
    const { code, name, phone, address, areaId, subAreaId, isActive } = bodyObj || {};
    const updatePayload: any = {};
    if (code !== undefined) updatePayload.code = String(code).trim().toUpperCase();
    if (name !== undefined) updatePayload.name = String(name).trim();
    if (phone !== undefined) updatePayload.phone = phone;
    if (address !== undefined) updatePayload.address = address;
    if (areaId !== undefined) updatePayload.area_id = areaId ? Number(areaId) : null;
    if (subAreaId !== undefined) updatePayload.sub_area_id = subAreaId ? Number(subAreaId) : null;
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase.from('customers').update(updatePayload).eq('id', custId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { customer: data } as T;
  }

  // 13. PRODUCTS PUT
  if (pathname.startsWith('/api/products/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const prodId = Number(pathname.split('/').pop());
    const { sku, name, category, unit, unitPrice, packsPerCarton, gramasiGrams, isActive } = bodyObj || {};
    const updatePayload: any = {};
    if (sku !== undefined) updatePayload.sku = String(sku).trim().toUpperCase();
    if (name !== undefined) updatePayload.name = String(name).trim();
    if (category !== undefined) updatePayload.category = category;
    if (unit !== undefined) updatePayload.unit = unit;
    if (unitPrice !== undefined) updatePayload.unit_price = Number(unitPrice);
    if (packsPerCarton !== undefined) updatePayload.packs_per_carton = packsPerCarton ? Number(packsPerCarton) : null;
    if (gramasiGrams !== undefined) updatePayload.gramasi_grams = gramasiGrams ? Number(gramasiGrams) : null;
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase.from('products').update(updatePayload).eq('id', prodId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { product: data } as T;
  }

  // 14. ADMIN AREAS & SUB AREAS (POST, PUT, DELETE)
  if (pathname === '/api/admin/areas' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { code, name, description } = bodyObj || {};
    const { data, error } = await supabase.from('areas').insert({
      code: String(code || '').trim().toUpperCase(),
      name: String(name || '').trim(),
      description: description || '',
      is_active: true,
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { area: data } as T;
  }

  if (pathname.startsWith('/api/admin/areas/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const areaId = Number(pathname.split('/').pop());
    const { code, name, description, isActive } = bodyObj || {};
    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (code !== undefined) updatePayload.code = String(code).trim().toUpperCase();
    if (name !== undefined) updatePayload.name = String(name).trim();
    if (description !== undefined) updatePayload.description = description;
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase.from('areas').update(updatePayload).eq('id', areaId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { area: data } as T;
  }

  if (pathname.startsWith('/api/admin/areas/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const areaId = Number(pathname.split('/').pop());
    const { error } = await supabase.from('areas').delete().eq('id', areaId);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  if (pathname === '/api/admin/sub-areas' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { areaId, code, name, description } = bodyObj || {};
    const { data, error } = await supabase.from('sub_areas').insert({
      area_id: Number(areaId),
      code: String(code || '').trim().toUpperCase(),
      name: String(name || '').trim(),
      description: description || '',
      is_active: true,
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { subArea: data } as T;
  }

  if (pathname.startsWith('/api/admin/sub-areas/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const saId = Number(pathname.split('/').pop());
    const { areaId, code, name, description, isActive } = bodyObj || {};
    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (areaId !== undefined) updatePayload.area_id = Number(areaId);
    if (code !== undefined) updatePayload.code = String(code).trim().toUpperCase();
    if (name !== undefined) updatePayload.name = String(name).trim();
    if (description !== undefined) updatePayload.description = description;
    if (isActive !== undefined) updatePayload.is_active = Boolean(isActive);

    const { data, error } = await supabase.from('sub_areas').update(updatePayload).eq('id', saId).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { subArea: data } as T;
  }

  if (pathname.startsWith('/api/admin/sub-areas/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const saId = Number(pathname.split('/').pop());
    const { error } = await supabase.from('sub_areas').delete().eq('id', saId);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  // 15. FIELD TRANSACTION SUBMISSIONS (Sales, Daily Reports, Sales Rep, Collector, Absence)
  if (pathname === '/api/sales' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { productId, transactionType, quantity, orderUnit, orderQty, unitPrice, clientName, notes, dateKey } = bodyObj || {};
    const dKey = dateKey || getJakartaDateKey();
    let prod: any = null;
    if (productId) {
      const { data: p } = await supabase.from('products').select('*').eq('id', productId).single();
      prod = p;
    }
    const qty = Number(quantity || 0);
    const price = Number(unitPrice || prod?.unit_price || 0);
    const totalAmount = qty * price;

    const { data, error } = await supabase.from('sales_reports').insert({
      user_id: user.id,
      product_id: productId ? Number(productId) : null,
      transaction_type: transactionType || 'sell_in',
      product_sku: prod?.sku || 'GENERAL',
      product_name: prod?.name || 'Produk',
      product_category: prod?.category || 'Umum',
      product_unit: prod?.unit || 'pcs',
      quantity: qty,
      order_unit: orderUnit || '',
      order_qty: orderQty ? Number(orderQty) : null,
      unit_price: price,
      applied_unit_price: price,
      total_amount: totalAmount,
      client_name: clientName || '',
      notes: notes || '',
      area_id: user.areaId,
      area_name: user.areaName || '',
      sub_area_id: user.subAreaId,
      sub_area_name: user.subAreaName || '',
      date_key: dKey,
      reported_at: new Date().toISOString(),
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { report: data } as T;
  }

  if (pathname === '/api/daily-reports' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { reportType, transactionType, clientName, visitStatus, notes, offerNotes, fieldNotes, eventName, targetSalesAmount, realizedSalesAmount, targetVisitors, realizedVisitors, expenses, totalExpense, obstacles, suggestions, items, photos, lat, lng, accuracy, dateKey } = bodyObj || {};
    const dKey = dateKey || getJakartaDateKey();
    const reportedIso = new Date().toISOString();

    const totalQty = (items || []).reduce((s: number, i: any) => s + Number(i.quantity || 0), 0);
    const totalSalesAmount = (items || []).reduce((s: number, i: any) => s + Number(i.totalAmount || 0), 0);

    const { data: reportData, error: reportErr } = await supabase.from('daily_reports').insert({
      user_id: user.id,
      report_type: reportType || 'spg_stay',
      transaction_type: transactionType || 'sell_out',
      date_key: dKey,
      lat: lat ? Number(lat) : null,
      lng: lng ? Number(lng) : null,
      accuracy: accuracy ? Number(accuracy) : null,
      client_name: clientName || '',
      visit_status: visitStatus || '',
      offer_notes: offerNotes || '',
      notes: notes || '',
      field_notes: fieldNotes || '',
      event_name: eventName || '',
      target_sales_amount: Number(targetSalesAmount || 0),
      realized_sales_amount: Number(realizedSalesAmount || 0),
      target_visitors: Number(targetVisitors || 0),
      realized_visitors: Number(realizedVisitors || 0),
      expenses_json: JSON.stringify(expenses || []),
      total_expense: Number(totalExpense || 0),
      obstacles: obstacles || '',
      suggestions: suggestions || '',
      total_qty: totalQty,
      total_sales_amount: totalSalesAmount,
      sales_items_json: JSON.stringify(items || []),
      area_id: user.areaId,
      area_name: user.areaName || '',
      sub_area_id: user.subAreaId,
      sub_area_name: user.subAreaName || '',
      reported_at: reportedIso,
    }).select().single();

    if (reportErr) throw new ApiError(reportErr.message, 400);

    if (Array.isArray(photos)) {
      for (const ph of photos) {
        if (ph.dataUrl) {
          const filename = await uploadDataUrlToStorage(ph.dataUrl, 'daily-photos');
          await supabase.from('daily_report_photos').insert({
            report_id: reportData.id,
            photo_kind: ph.kind || 'activity',
            photo_filename: filename,
            captured_at: reportedIso,
          });
        }
      }
    }

    return { report: reportData } as T;
  }

  if (pathname === '/api/sales-rep/reports' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { subType, transactionType, clientName, customerId, customerCode, customerPhone, customerAddress, offerNotes, offerStatus, followUpDate, items, outletName, outletAddress, outletOwner, outletPhone, outletType, outletPotential, notes, fieldNotes, photos, lat, lng, accuracy, dateKey } = bodyObj || {};
    const dKey = dateKey || getJakartaDateKey();
    const reportedIso = new Date().toISOString();

    const poTotalQty = (items || []).reduce((s: number, i: any) => s + Number(i.quantity || 0), 0);
    const poTotalAmount = (items || []).reduce((s: number, i: any) => s + Number(i.totalAmount || 0), 0);

    const uploadedPhotos = [];
    if (Array.isArray(photos)) {
      for (const ph of photos) {
        if (typeof ph === 'string' && ph.startsWith('data:')) {
          const fn = await uploadDataUrlToStorage(ph, 'sales-rep-photos');
          uploadedPhotos.push(fn);
        } else if (ph.filename) {
          uploadedPhotos.push(ph.filename);
        }
      }
    }

    const { data, error } = await supabase.from('sales_rep_reports').insert({
      user_id: user.id,
      sub_type: subType || 'penawaran',
      transaction_type: transactionType || 'sell_in',
      date_key: dKey,
      lat: lat ? Number(lat) : null,
      lng: lng ? Number(lng) : null,
      accuracy: accuracy ? Number(accuracy) : null,
      client_name: clientName || '',
      customer_id: customerId ? Number(customerId) : null,
      customer_code: customerCode || '',
      customer_phone: customerPhone || '',
      customer_address: customerAddress || '',
      customer_area_name: user.areaName || '',
      customer_sub_area_name: user.subAreaName || '',
      offer_notes: offerNotes || '',
      offer_status: offerStatus || '',
      follow_up_date: followUpDate || '',
      po_items_json: JSON.stringify(items || []),
      po_total_qty: poTotalQty,
      po_total_amount: poTotalAmount,
      outlet_name: outletName || '',
      outlet_address: outletAddress || '',
      outlet_owner: outletOwner || '',
      outlet_phone: outletPhone || '',
      outlet_type: outletType || '',
      outlet_potential: outletPotential || '',
      notes: notes || '',
      field_notes: fieldNotes || '',
      photos_json: JSON.stringify(uploadedPhotos),
      area_id: user.areaId,
      area_name: user.areaName || '',
      sub_area_id: user.subAreaId,
      sub_area_name: user.subAreaName || '',
      reported_at: reportedIso,
    }).select().single();

    if (error) throw new ApiError(error.message, 400);
    return { report: data } as T;
  }

  if (pathname === '/api/collector/reports' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { customerId, customerName, invoiceId, invoiceNumber, invoiceTotal, visitStatus, collectedAmount, remainingAmount, paymentMethod, promiseDate, reason, notes, fieldNotes, photoBase64, lat, lng, accuracy, dateKey } = bodyObj || {};
    const dKey = dateKey || getJakartaDateKey();
    const visitedIso = new Date().toISOString();

    let filename = '';
    if (photoBase64) {
      filename = await uploadDataUrlToStorage(photoBase64, 'collection-photos');
    }

    const { data, error } = await supabase.from('collection_reports').insert({
      user_id: user.id,
      customer_id: Number(customerId),
      customer_name: customerName || '',
      invoice_id: Number(invoiceId),
      invoice_number: invoiceNumber || '',
      invoice_total: Number(invoiceTotal || 0),
      visit_status: visitStatus || 'Bayar Lunas',
      collected_amount: Number(collectedAmount || 0),
      remaining_amount: Number(remainingAmount || 0),
      payment_method: paymentMethod || 'Tunai',
      promise_date: promiseDate || '',
      reason: reason || '',
      notes: notes || '',
      field_notes: fieldNotes || '',
      lat: lat ? Number(lat) : null,
      lng: lng ? Number(lng) : null,
      accuracy: accuracy ? Number(accuracy) : null,
      photo_filename: filename,
      area_id: user.areaId,
      area_name: user.areaName || '',
      sub_area_id: user.subAreaId,
      sub_area_name: user.subAreaName || '',
      date_key: dKey,
      visited_at: visitedIso,
    }).select().single();

    if (error) throw new ApiError(error.message, 400);

    if (invoiceId && (Number(collectedAmount || 0) > 0 || visitStatus === 'Bayar Lunas')) {
      const { data: inv } = await supabase.from('invoices').select('total_amount, paid_amount').eq('id', invoiceId).single();
      if (inv) {
        const newPaid = Number(inv.paid_amount || 0) + Number(collectedAmount || 0);
        const newRem = Math.max(0, Number(inv.total_amount) - newPaid);
        const newStatus = newRem === 0 ? 'Lunas' : (newPaid > 0 ? 'Sebagian' : 'Belum Lunas');
        await supabase.from('invoices').update({
          paid_amount: newPaid,
          remaining_amount: newRem,
          status: newStatus,
          updated_at: visitedIso,
        }).eq('id', invoiceId);
      }
    }

    return { report: data } as T;
  }

  if (pathname === '/api/absence-reports' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { absenceType, startDate, endDate, reason, fieldNotes, photoBase64, lat, lng, accuracy, dateKey } = bodyObj || {};
    const dKey = dateKey || getJakartaDateKey();
    const submittedIso = new Date().toISOString();

    let filename = '';
    if (photoBase64) {
      filename = await uploadDataUrlToStorage(photoBase64, 'absence-photos');
    }

    const { data, error } = await supabase.from('absence_reports').insert({
      user_id: user.id,
      absence_type: absenceType || 'Izin',
      start_date: startDate || dKey,
      end_date: endDate || dKey,
      reason: reason || '',
      field_notes: fieldNotes || '',
      lat: lat ? Number(lat) : null,
      lng: lng ? Number(lng) : null,
      accuracy: accuracy ? Number(accuracy) : null,
      photo_filename: filename,
      area_id: user.areaId,
      area_name: user.areaName || '',
      sub_area_id: user.subAreaId,
      sub_area_name: user.subAreaName || '',
      date_key: dKey,
      submitted_at: submittedIso,
    }).select().single();

    if (error) throw new ApiError(error.message, 400);
    return { report: data } as T;
  }

  // 16. ADMIN ATTACHMENTS (GET, POST, DELETE)
  if (pathname === '/api/admin/attachments' && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { data, error } = await supabase.from('report_attachments').select('*').order('created_at', { ascending: false });
    if (error) throw new ApiError(error.message, 400);
    return {
      attachments: (data || []).map((att: any) => ({
        id: att.id,
        targetType: att.target_type,
        targetId: att.target_id,
        photoFilename: att.photo_filename,
        photoUrl: resolveStorageUrl(att.photo_filename),
        note: att.note,
        uploadedByName: att.uploaded_by_name || 'Admin',
        createdAt: att.created_at,
      })),
    } as T;
  }

  if (pathname === '/api/admin/attachments' && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { targetType, targetId, photoBase64, note } = bodyObj || {};
    const filename = await uploadDataUrlToStorage(photoBase64, 'attachments');
    const { data, error } = await supabase.from('report_attachments').insert({
      target_type: targetType || 'attendance',
      target_id: Number(targetId),
      photo_filename: filename,
      note: note || '',
      uploaded_by: user.id,
      uploaded_by_name: user.fullName || 'Admin',
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { attachment: { ...data, photoUrl: resolveStorageUrl(data.photo_filename) } } as T;
  }

  if (pathname.startsWith('/api/admin/attachments/') && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const attId = Number(pathname.split('/').pop());
    const { error } = await supabase.from('report_attachments').delete().eq('id', attId);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  // 17. EMPLOYEE TARGETS (Admin & Leader)
  if ((pathname === '/api/admin/employee-targets' || pathname === '/api/leader/employee-targets') && method === 'GET') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { data, error } = await supabase.from('employee_targets').select('*, users(full_name, role)');
    if (error) throw new ApiError(error.message, 400);
    return {
      targets: (data || []).map((t: any) => ({
        id: t.id,
        userId: t.user_id,
        userName: t.users?.full_name || '',
        period: t.period,
        targetAmount: t.target_amount,
        targetQty: t.target_qty,
        targetTons: t.target_tons,
        productId: t.product_id,
        productIds: JSON.parse(t.product_ids_json || '[]'),
        category: t.category,
      })),
    } as T;
  }

  if ((pathname === '/api/admin/employee-targets' || pathname === '/api/leader/employee-targets') && method === 'POST') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const { userId, period, targetAmount, targetQty, targetTons, productId, productIds, category } = bodyObj || {};
    const { data, error } = await supabase.from('employee_targets').insert({
      user_id: Number(userId),
      period: period || 'bulanan',
      target_amount: Number(targetAmount || 0),
      target_qty: Number(targetQty || 0),
      target_tons: Number(targetTons || 0),
      product_id: productId ? Number(productId) : null,
      product_ids_json: JSON.stringify(productIds || []),
      category: category || null,
    }).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { target: data } as T;
  }

  if (pathname.startsWith('/api/leader/employee-targets/') && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const tid = Number(pathname.split('/').pop());
    const { period, targetAmount, targetQty, targetTons, productId, productIds, category } = bodyObj || {};
    const updatePayload: any = { updated_at: new Date().toISOString() };
    if (period !== undefined) updatePayload.period = period;
    if (targetAmount !== undefined) updatePayload.target_amount = Number(targetAmount);
    if (targetQty !== undefined) updatePayload.target_qty = Number(targetQty);
    if (targetTons !== undefined) updatePayload.target_tons = Number(targetTons);
    if (productId !== undefined) updatePayload.product_id = productId ? Number(productId) : null;
    if (productIds !== undefined) updatePayload.product_ids_json = JSON.stringify(productIds);
    if (category !== undefined) updatePayload.category = category;

    const { data, error } = await supabase.from('employee_targets').update(updatePayload).eq('id', tid).select().single();
    if (error) throw new ApiError(error.message, 400);
    return { target: data } as T;
  }

  if ((pathname.startsWith('/api/admin/employee-targets/') || pathname.startsWith('/api/leader/employee-targets/')) && method === 'DELETE') {
    const user = await verifySessionUser(authToken);
    if (!user) throw new ApiError('Unauthorized', 401);
    const tid = Number(pathname.split('/').pop());
    const { error } = await supabase.from('employee_targets').delete().eq('id', tid);
    if (error) throw new ApiError(error.message, 400);
    return { ok: true } as T;
  }

  // 18. ADMIN SETTINGS PUT
  if (pathname === '/api/admin/settings-targets' && method === 'PUT') {
    const user = await verifySessionUser(authToken);
    if (!user || user.role !== 'Super Admin') throw new ApiError('Akses ditolak.', 403);
    const { allowPriceAdjustment, globalTargetPeriod, globalTargetAmount, globalTargetQty, globalTargetTons } = bodyObj || {};
    const upserts = [];
    if (allowPriceAdjustment !== undefined) upserts.push({ key: 'allow_price_adjustment', value: String(allowPriceAdjustment) });
    if (globalTargetPeriod !== undefined) upserts.push({ key: 'global_target_period', value: String(globalTargetPeriod) });
    if (globalTargetAmount !== undefined) upserts.push({ key: 'global_target_amount', value: String(globalTargetAmount) });
    if (globalTargetQty !== undefined) upserts.push({ key: 'global_target_qty', value: String(globalTargetQty) });
    if (globalTargetTons !== undefined) upserts.push({ key: 'global_target_tons', value: String(globalTargetTons) });

    if (upserts.length > 0) {
      await supabase.from('app_settings').upsert(upserts);
    }
    return { ok: true } as T;
  }

  throw new ApiError(`Endpoint tidak ditemukan: ${method} ${pathname}`, 404);
}
