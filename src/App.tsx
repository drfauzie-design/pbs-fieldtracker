import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { AppHeader } from './components/AppHeader';
import { AuthScreen } from './components/AuthScreen';
import { EntityDrilldownProvider } from './components/EntityDrilldownContext';
import { FieldWorkspace } from './components/FieldWorkspace';
import { PhotoLightboxModal } from './components/PhotoLightboxModal';
import { PublicEventSurveyScreen } from './components/PublicEventSurveyScreen';
import { getRoleRank, LightboxPhoto, User } from './types';
import {
  ApiError,
  apiFetch,
  clearStoredAuthSession,
  getAuthToken,
  getStoredAuthUser,
  setStoredAuthUser,
} from './utils/api';

export default function App() {
  const [user, setUser] = useState<User | null>(() => {
    if (typeof window === 'undefined') return null;
    const token = getAuthToken();
    return token ? getStoredAuthUser() : null;
  });
  const [booting, setBooting] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    // Jika token & profil user sudah tersimpan, langsung tampilkan workspace tanpa layar loading / login ulang
    if (getAuthToken() && getStoredAuthUser()) return false;
    return true;
  });
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [customLogoUrl, setCustomLogoUrl] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<LightboxPhoto | null>(null);
  const [showExitConfirmModal, setShowExitConfirmModal] = useState(false);
  const [isSurveyView, setIsSurveyView] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = new URLSearchParams(window.location.search);
    return p.has('survey') || p.has('code');
  });

  const lastVerifyRef = useRef<number>(0);
  const verifyingSessionRef = useRef<boolean>(false);
  const historyGuardPushedRef = useRef<boolean>(false);
  const allowExitRef = useRef<boolean>(false);
  const lightboxPhotoRef = useRef<LightboxPhoto | null>(null);
  const userRef = useRef<User | null>(user);

  useEffect(() => {
    lightboxPhotoRef.current = lightboxPhoto;
  }, [lightboxPhoto]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const verifyCurrentSession = useCallback(async (force = false) => {
    const token = getAuthToken();
    if (!token) return;
    if (verifyingSessionRef.current) return;
    const now = Date.now();
    if (!force && now - lastVerifyRef.current < 15000) return;

    verifyingSessionRef.current = true;
    lastVerifyRef.current = now;
    try {
      const meRes = await apiFetch<{ user: User }>('/api/auth/me');
      if (meRes?.user?.id) {
        setStoredAuthUser(meRes.user);
        setUser((prev) => {
          if (
            prev &&
            prev.id === meRes.user.id &&
            prev.fullName === meRes.user.fullName &&
            prev.role === meRes.user.role &&
            prev.areaId === meRes.user.areaId &&
            prev.subAreaId === meRes.user.subAreaId &&
            prev.isActive === meRes.user.isActive
          ) {
            return prev;
          }
          return meRes.user;
        });
      }
    } catch (err: any) {
      // Hanya keluarkan user jika server secara eksplisit menyatakan sesi berakhir/tidak valid (HTTP 401).
      // Jangan pernah reset ke layar login akibat error jaringan, timeout, atau HP baru bangun dari sleep.
      if (err instanceof ApiError && err.status === 401) {
        clearStoredAuthSession();
        historyGuardPushedRef.current = false;
        setShowExitConfirmModal(false);
        setUser(null);
      }
    } finally {
      verifyingSessionRef.current = false;
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [bootRes, logoRes] = await Promise.all([
          apiFetch<{ needsAdminSetup: boolean }>('/api/auth/bootstrap-status'),
          apiFetch<{ hasCustomLogo: boolean; logoUrl: string | null }>('/api/branding/logo'),
        ]);
        if (active) {
          setNeedsAdminSetup(bootRes.needsAdminSetup);
          setCustomLogoUrl(logoRes.logoUrl || null);
        }
      } catch {
        // ignore if offline on boot
      }

      if (active && getAuthToken()) {
        await verifyCurrentSession(true);
      }

      if (active) setBooting(false);
    })();
    return () => {
      active = false;
    };
  }, [verifyCurrentSession]);

  // Silent session check when phone wakes up from sleep / screen saver or user returns to tab
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && getAuthToken()) {
        void verifyCurrentSession(false);
      }
    };
    const handleWindowFocus = () => {
      if (getAuthToken()) {
        void verifyCurrentSession(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [verifyCurrentSession]);

  // Guard mobile Back button / swipe-back gesture & accidental tab close when logged in
  useEffect(() => {
    if (!user || isSurveyView) {
      historyGuardPushedRef.current = false;
      setShowExitConfirmModal(false);
      return;
    }

    allowExitRef.current = false;
    if (!historyGuardPushedRef.current) {
      try {
        window.history.pushState({ pbsExitGuard: true }, '', window.location.href);
        historyGuardPushedRef.current = true;
      } catch {
        // ignore restricted history environments
      }
    }

    const handlePopState = () => {
      if (allowExitRef.current) return;
      if (!userRef.current) return;

      // Jika popup foto sedang terbuka, tutup foto saja tanpa memunculkan dialog keluar aplikasi
      if (lightboxPhotoRef.current) {
        setLightboxPhoto(null);
        try {
          window.history.pushState({ pbsExitGuard: true }, '', window.location.href);
        } catch {
          // ignore
        }
        return;
      }

      historyGuardPushedRef.current = false;
      setShowExitConfirmModal(true);
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (allowExitRef.current || !userRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [user, isSurveyView]);

  const handleCancelExit = () => {
    setShowExitConfirmModal(false);
    allowExitRef.current = false;
    if (!historyGuardPushedRef.current && user && !isSurveyView) {
      try {
        window.history.pushState({ pbsExitGuard: true }, '', window.location.href);
        historyGuardPushedRef.current = true;
      } catch {
        // ignore
      }
    }
  };

  const handleConfirmExit = () => {
    allowExitRef.current = true;
    historyGuardPushedRef.current = false;
    setShowExitConfirmModal(false);
    window.history.back();
    // Jika riwayat sebelumnya kosong (tab baru desktop), pulihkan guard setelah jeda singkat
    window.setTimeout(() => {
      allowExitRef.current = false;
      if (userRef.current && !isSurveyView && !historyGuardPushedRef.current) {
        try {
          window.history.pushState({ pbsExitGuard: true }, '', window.location.href);
          historyGuardPushedRef.current = true;
        } catch {
          // ignore
        }
      }
    }, 600);
  };

  const handleLogout = async () => {
    allowExitRef.current = true;
    historyGuardPushedRef.current = false;
    setShowExitConfirmModal(false);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    clearStoredAuthSession();
    setUser(null);
    allowExitRef.current = false;
  };

  return (
    <div className="min-h-screen overscroll-y-contain bg-slate-50 text-slate-950 dark:bg-slate-950 dark:text-slate-100 transition-colors duration-150">
      {/* Persistent Header on ALL pages with CV. Pangan Berkah Sentosa in top-right corner */}
      <AppHeader
        user={user}
        logoUrl={customLogoUrl}
        onLogout={user ? handleLogout : undefined}
      />

      {isSurveyView ? (
        <PublicEventSurveyScreen
          logoUrl={customLogoUrl}
          onGoToLogin={() => setIsSurveyView(false)}
        />
      ) : booting ? (
        <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center p-6">
          <div className="text-sm font-bold text-slate-600 dark:text-slate-400">Memuat sistem...</div>
        </div>
      ) : !user ? (
        <AuthScreen
          needsAdminSetup={needsAdminSetup}
          logoUrl={customLogoUrl}
          onAuthenticated={(loggedInUser) => {
            setStoredAuthUser(loggedInUser);
            setNeedsAdminSetup(false);
            allowExitRef.current = false;
            lastVerifyRef.current = Date.now();
            setUser(loggedInUser);
          }}
        />
      ) : (
        <EntityDrilldownProvider onOpenPhoto={setLightboxPhoto}>
          {getRoleRank(user.role) >= 3 ? (
            <AdminDashboard
              currentUser={user}
              logoUrl={customLogoUrl}
              onLogoUpdated={setCustomLogoUrl}
              onOpenPhoto={setLightboxPhoto}
            />
          ) : (
            <FieldWorkspace user={user} onOpenPhoto={setLightboxPhoto} />
          )}
        </EntityDrilldownProvider>
      )}

      <PhotoLightboxModal photo={lightboxPhoto} onClose={() => setLightboxPhoto(null)} />

      {showExitConfirmModal && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exit-confirm-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden">
            <div className="border-b border-slate-200 dark:border-slate-800 bg-[#0f2447] px-5 py-4 text-white">
              <h3 id="exit-confirm-title" className="text-base font-extrabold">
                Yakin keluar dari aplikasi?
              </h3>
              <p className="mt-1 text-xs text-slate-200">
                Pilih &ldquo;Batal&rdquo; agar tetap berada di halaman ini tanpa kehilangan inputan form Anda.
              </p>
            </div>
            <div className="flex items-center gap-2.5 px-5 py-4 bg-slate-50 dark:bg-slate-900/60">
              <button
                type="button"
                onClick={handleCancelExit}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-sm font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmExit}
                className="flex-1 min-h-[44px] rounded-xl bg-orange-600 text-sm font-extrabold text-white hover:bg-orange-700 transition shadow-sm cursor-pointer"
              >
                Ya, Keluar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

