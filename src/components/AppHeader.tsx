import React from 'react';
import { LogOut } from 'lucide-react';
import { ThemeToggleButton } from '../context/ThemeContext';
import { getRoleDisplayLabel, User } from '../types';
import { CompanyLogo } from './CompanyLogo';
import { PWAInstallButton } from './PWAInstallButton';

interface AppHeaderProps {
  user: User | null;
  logoUrl?: string | null;
  onLogout?: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = ({ user, logoUrl, onLogout }) => {
  return (
    <header className="sticky top-0 z-30 w-full border-b-2 border-orange-600 bg-white shadow-xs dark:bg-slate-900/95 dark:border-orange-500 backdrop-blur-xs transition-colors duration-150">
      <div className="mx-auto flex max-w-7xl flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2 sm:h-14 sm:py-0 sm:px-6">
        {/* Company Brand: Top-left on mobile, Top-right on desktop */}
        <div className="order-1 sm:order-3 flex min-w-0 items-center gap-2 sm:ml-auto sm:shrink-0">
          <CompanyLogo size="sm" logoUrl={logoUrl} />
          <span className="text-xs sm:text-base font-extrabold tracking-tight text-slate-950 dark:text-white truncate sm:whitespace-nowrap">
            CV. Pangan Berkah Sentosa
          </span>
        </div>

        {/* Action Buttons: Top-right on mobile, Left-middle on desktop */}
        <div className="order-2 sm:order-2 flex items-center gap-1.5 shrink-0">
          <ThemeToggleButton />
          <PWAInstallButton />
          {user && onLogout && (
            <button
              type="button"
              onClick={onLogout}
              title="Keluar Akun"
              className="inline-flex min-h-[36px] sm:min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-800 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5 text-slate-700 dark:text-slate-300" />
              <span className="hidden min-[380px]:inline">Keluar</span>
            </button>
          )}
        </div>

        {/* User Identity: Clean full-width sub-bar on mobile, Far-left on desktop */}
        <div className="order-3 sm:order-1 flex w-full sm:w-auto min-w-0 items-center gap-2 border-t border-slate-100 pt-1.5 sm:border-t-0 sm:pt-0 dark:border-slate-800">
          {user ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-xs font-extrabold text-amber-400 dark:bg-slate-800 dark:text-amber-300 dark:border dark:border-slate-700">
                {user.fullName
                  .split(' ')
                  .slice(0, 2)
                  .map((s) => s[0]?.toUpperCase() || '')
                  .join('')}
              </span>
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-xs sm:text-sm font-bold text-slate-950 dark:text-slate-100 sm:max-w-[180px] md:max-w-[220px]">
                  {user.fullName}
                </div>
                <div className="text-[11px] font-semibold text-orange-700 dark:text-orange-400 truncate sm:max-w-[240px] md:max-w-[320px] lg:max-w-none">
                  {getRoleDisplayLabel(user.role)}{user.areaName ? ` · Area ${user.areaName}` : ''}
                </div>
              </div>
            </div>
          ) : (
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
              Portal Lapangan
            </span>
          )}
        </div>
      </div>
    </header>
  );
};
