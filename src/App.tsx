import { useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { AppHeader } from './components/AppHeader';
import { AuthScreen } from './components/AuthScreen';
import { EntityDrilldownProvider } from './components/EntityDrilldownContext';
import { FieldWorkspace } from './components/FieldWorkspace';
import { PhotoLightboxModal } from './components/PhotoLightboxModal';
import { PublicEventSurveyScreen } from './components/PublicEventSurveyScreen';
import { getRoleRank, LightboxPhoto, User } from './types';
import { apiFetch, setAuthToken } from './utils/api';

export default function App() {
  const [booting, setBooting] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [customLogoUrl, setCustomLogoUrl] = useState<string | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<LightboxPhoto | null>(null);
  const [isSurveyView, setIsSurveyView] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const p = new URLSearchParams(window.location.search);
    return p.has('survey') || p.has('code');
  });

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
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error on logout
    }
    setAuthToken(null);
    setUser(null);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-950 dark:bg-slate-950 dark:text-slate-100 transition-colors duration-150">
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
            setNeedsAdminSetup(false);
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
    </div>
  );
}
