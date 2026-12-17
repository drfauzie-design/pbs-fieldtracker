import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const msg = error instanceof Error ? error.message : String(error || 'Terjadi kesalahan sistem.');
    return { hasError: true, errorMessage: msg };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('App render error caught by AppErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-orange-300 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-lg text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-100 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-extrabold text-slate-950 dark:text-white">
                Tampilan Mengalami Gangguan
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                Terjadi kendala saat memuat halaman. Muat ulang aplikasi untuk memulihkan sesi Anda.
              </p>
              {this.state.errorMessage && (
                <p className="mt-2 rounded-lg bg-slate-100 dark:bg-slate-800 px-3 py-2 font-mono text-[11px] text-slate-700 dark:text-slate-300 break-words">
                  {this.state.errorMessage}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-extrabold text-white hover:bg-orange-700 transition cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Muat Ulang Halaman</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
